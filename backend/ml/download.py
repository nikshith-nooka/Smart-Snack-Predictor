"""Download the raw datasets into backend/data/raw. Skips files that already exist.

Large files are fetched as parallel, resumable byte ranges: rerunning after an
interruption only fetches the chunks that are still missing.

Usage: python -m ml.download [file ...]            (from backend/)
"""
import shutil
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAW = Path(__file__).resolve().parents[1] / "data" / "raw"
CHUNK = 8 << 20
WORKERS = 4  # Open Food Facts answers 429 to more aggressive parallelism
UA = {"User-Agent": "smart-snack-predictor-dataset-builder"}

SOURCES = {
    # Open Food Facts full export, ODbL. ~1.6 GB gzipped.
    "openfoodfacts.csv.gz": "https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz",
    # USDA FoodData Central SR Legacy, public domain. ~6 MB.
    "usda_sr_legacy.zip": "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip",
    # USDA FoodData Central FNDDS ("survey foods": dishes as eaten), public domain. ~3 MB. Used by ml.build_recipes.
    "usda_fndds.zip": "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_csv_2024-10-31.zip",
    # GoEmotions (simplified split), Apache-2.0.
    "goemotions_train.parquet": "https://huggingface.co/datasets/google-research-datasets/go_emotions/resolve/main/simplified/train-00000-of-00001.parquet",
    "goemotions_validation.parquet": "https://huggingface.co/datasets/google-research-datasets/go_emotions/resolve/main/simplified/validation-00000-of-00001.parquet",
    "goemotions_test.parquet": "https://huggingface.co/datasets/google-research-datasets/go_emotions/resolve/main/simplified/test-00000-of-00001.parquet",
}


def size_of(url: str) -> int:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=60) as r:
        return int(r.headers["Content-Length"])


def fetch_range(url: str, path: Path, start: int, end: int) -> None:
    """Fetch bytes [start, end] into path, resuming a partial chunk file."""
    want = end - start + 1
    for attempt in range(1, 101):
        have = path.stat().st_size if path.exists() else 0
        if have >= want:
            return
        try:
            req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={start + have}-{end}"})
            with urllib.request.urlopen(req, timeout=120) as resp, open(path, "ab") as out:
                if resp.status != 206:
                    raise OSError(f"server ignored range request (HTTP {resp.status})")
                shutil.copyfileobj(resp, out, length=1 << 16)
        except OSError as err:  # URLError, timeouts and connection resets are all OSError
            print(f"  {path.name}: retry {attempt} ({err})", flush=True)
            time.sleep(min(60, 3 * attempt))
    raise SystemExit(f"giving up on {path}; rerun to resume")


def fetch(name: str, url: str) -> None:
    dest = RAW / name
    if dest.exists():
        print(f"skip  {name} (exists)")
        return
    total = size_of(url)
    parts_dir = RAW / f"{name}.parts"
    parts_dir.mkdir(exist_ok=True)
    ranges = [(i, s, min(s + CHUNK, total) - 1) for i, s in enumerate(range(0, total, CHUNK))]
    print(f"fetch {name} ({total / 1e6:.0f} MB in {len(ranges)} chunks) <- {url}", flush=True)
    done = 0

    def job(r):
        nonlocal done
        i, s, e = r
        fetch_range(url, parts_dir / f"{i:05d}", s, e)
        done += 1
        if done % 10 == 0 or done == len(ranges):
            print(f"  {done}/{len(ranges)} chunks", flush=True)

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(job, ranges))
    tmp = dest.with_suffix(dest.suffix + ".part")
    with open(tmp, "wb") as out:
        for i, _, _ in ranges:
            with open(parts_dir / f"{i:05d}", "rb") as f:
                shutil.copyfileobj(f, out)
    if tmp.stat().st_size != total:
        raise SystemExit(f"{name}: size mismatch ({tmp.stat().st_size} != {total}); delete {parts_dir} and rerun")
    tmp.replace(dest)  # only a complete download gets the final name
    shutil.rmtree(parts_dir)
    print(f"done  {name} ({total / 1e6:.1f} MB)")


def main(names: list[str]) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    for name, url in SOURCES.items():
        if not names or name in names:
            fetch(name, url)


if __name__ == "__main__":
    main(sys.argv[1:])
