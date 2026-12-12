"""Measure the photo recogniser and calibrate its "not sure" threshold.

1. Food-101 test split (25,250 photos; used only for evaluation, never training):
   a) the standard zero-shot benchmark over Food-101's own 101 class names;
   b) the app as shipped: photos of the Food-101 classes that are in the app's label list, ranked
      against the app's full list (other snacks and the not-food labels included).
2. Threshold: chosen on half of (b) as the lowest top-1 probability at which answers given are at
   least 90 % right; reported on the other half.
3. Optional real photos: a folder of <label>__<n>.jpg files plus meta.json (see MODEL_CARD_VISION.md).

Usage: python -m ml.eval_vision [--photos DIR]          (from backend/)
Writes backend/models/vision_metrics.json.
"""
import argparse
import io
import json
import time
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
from PIL import Image

from app.vision import LABELS, SNACKS, PhotoRecognizer

BACKEND = Path(__file__).resolve().parents[1]
FOOD101 = BACKEND / "data" / "raw" / "food101" / "data"
TARGET_PRECISION = 0.95  # Food-101 photos are cleaner than phone snaps, so aim high
ALIASES = {"chicken_quesadilla": "quesadilla"}


def food101() -> tuple[list[str], list[bytes], np.ndarray]:
    names, images, labels = None, [], []
    for f in sorted(FOOD101.glob("validation-*.parquet")):
        pf = pq.ParquetFile(f)
        names = names or json.loads(pf.schema_arrow.metadata[b"huggingface"])["info"]["features"]["label"]["names"]
        t = pf.read()
        images += [d["bytes"] for d in t.column("image").to_pylist()]
        labels += t.column("label").to_pylist()
    return names, images, np.array(labels)


def embed_all(rec: PhotoRecognizer, blobs: list[bytes], batch: int = 64) -> np.ndarray:
    out, t0 = [], time.time()
    for i in range(0, len(blobs), batch):
        out.append(rec.embed([Image.open(io.BytesIO(b)) for b in blobs[i:i + batch]]))
        if i % (batch * 40) == 0:
            print(f"  {i}/{len(blobs)} ({time.time() - t0:.0f}s)", flush=True)
    return np.concatenate(out)


def topk(p: np.ndarray, truth: np.ndarray, k: int) -> float:
    return float((np.argsort(-p, axis=1)[:, :k] == truth[:, None]).any(axis=1).mean())


def threshold_curve(conf: np.ndarray, right: np.ndarray) -> list[dict]:
    return [{"threshold": t, "answered": round(float((conf >= t).mean()), 3),
             "accuracy_when_answered": round(float(right[conf >= t].mean()), 3) if (conf >= t).any() else None}
            for t in np.round(np.arange(0.05, 0.96, 0.05), 2).tolist()]


def main(photos: Path | None) -> None:
    rec = PhotoRecognizer()
    rec.torch.set_num_threads(8)
    names, blobs, y = food101()
    print(f"Food-101 test: {len(blobs)} photos")
    cache = BACKEND / "data" / "processed" / "food101_test_embeddings.npy"  # reruns skip the slow part
    emb = np.load(cache) if cache.exists() else embed_all(rec, blobs)
    np.save(cache, emb)

    # (a) standard benchmark
    p101 = rec.probabilities(emb, rec.text_embeddings([n.replace("_", " ") for n in names]))
    bench = {"top1": round(topk(p101, y, 1), 4), "top5": round(topk(p101, y, 5), 4), "n": len(y), "classes": 101}

    # (b) app vocabulary on covered classes
    mapped = {i: LABELS.index(ALIASES.get(n, n.replace("_", " "))) for i, n in enumerate(names)
              if ALIASES.get(n, n.replace("_", " ")) in SNACKS}
    keep = np.isin(y, list(mapped))
    truth = np.array([mapped[c] for c in y[keep]])
    p = rec.probabilities(emb[keep])
    conf, right = p.max(axis=1), p.argmax(axis=1) == truth
    rng = np.random.default_rng(0)
    cal = rng.random(len(truth)) < 0.5
    curve_cal = threshold_curve(conf[cal], right[cal])
    chosen = next((c["threshold"] for c in curve_cal if c["accuracy_when_answered"] and c["accuracy_when_answered"] >= TARGET_PRECISION), 0.5)
    held = ~cal
    app = {
        "covered_classes": sorted(names[i] for i in mapped), "n": int(keep.sum()), "labels_in_app": len(LABELS),
        "top1": round(float(right.mean()), 4), "top3": round(topk(p, truth, 3), 4), "top5": round(topk(p, truth, 5), 4),
        "unsure_threshold": chosen,
        "held_out_half": {"n": int(held.sum()), "answered": round(float((conf[held] >= chosen).mean()), 4),
                          "accuracy_when_answered": round(float(right[held][conf[held] >= chosen].mean()), 4),
                          "top3_contains_truth_when_unsure": round(topk(p[held][conf[held] < chosen], truth[held][conf[held] < chosen], 3), 4)},
        "threshold_curve_calibration_half": curve_cal,
    }
    per_class = {names[c]: round(float(right[y[keep] == c].mean()), 3) for c in mapped}
    app["worst_classes"] = dict(sorted(per_class.items(), key=lambda kv: kv[1])[:8])
    result = {"model": "google/siglip-base-patch16-224", "date": time.strftime("%Y-%m-%d"),
              "food101_standard": bench, "food101_app_vocabulary": app}

    if photos:
        meta = json.loads((photos / "meta.json").read_text())
        imgs = [Image.open(photos / m["file"]) for m in meta]
        pe = rec.probabilities(rec.embed(imgs))
        t = np.array([LABELS.index(m["label"]) for m in meta])
        c = pe.max(axis=1)
        result["real_photos"] = {
            "n": len(meta), "source": "Wikimedia Commons, public-domain / CC0 files only (not redistributed)",
            "top1": round(topk(pe, t, 1), 4), "top3": round(topk(pe, t, 3), 4),
            "answered": round(float((c >= chosen).mean()), 4),
            "accuracy_when_answered": round(float((pe.argmax(1) == t)[c >= chosen].mean()), 4) if (c >= chosen).any() else None,
            "misses": [{"file": m["file"], "truth": m["label"], "guess": LABELS[int(pe[i].argmax())], "p": round(float(c[i]), 3)}
                       for i, m in enumerate(meta) if pe[i].argmax() != t[i]],
        }
    (BACKEND / "models" / "vision_metrics.json").write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items()}, indent=1)[:4000])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--photos", type=Path)
    main(ap.parse_args().photos)
