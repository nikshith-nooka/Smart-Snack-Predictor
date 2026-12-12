"""Download USDA MyPlate Kitchen recipe pages and photos into backend/data/raw/myplate/.

myplate.gov no longer resolves, so pages come from the Internet Archive's copies (the `id_`
form returns the page exactly as archived). Skips files that already exist; rerun to resume.

Usage: python -m ml.download_recipes            (from backend/)
"""
import http.client
import json
import re
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAW = Path(__file__).resolve().parents[1] / "data" / "raw" / "myplate"
UA = {"User-Agent": "smart-snack-predictor-dataset-builder"}
CDX = ("https://web.archive.org/cdx/search/cdx?url=myplate.gov/recipes/*&output=json&fl=original,timestamp"
       "&filter=statuscode:200&collapse=urlkey&limit=20000")
WAYBACK = "https://web.archive.org/web/2025id_/"
PAUSE = 3  # seconds between requests: the archive allows roughly 15 a minute


def get(url: str, tries: int = 4) -> bytes | None:
    for attempt in range(1, tries + 1):
        time.sleep(PAUSE)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r:
                return r.read()
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return None
            print(f"  retry {attempt} {url[-60:]} ({err.code})", flush=True)
        except (OSError, http.client.HTTPException) as err:  # incl. a cut-off body (IncompleteRead)
            print(f"  retry {attempt} {url[-60:]} ({err})", flush=True)
        if attempt < tries:
            time.sleep(30 * attempt)  # the archive refuses connections for a while after bursts
    return None


def slugs() -> dict[str, str]:
    """Recipe slug -> timestamp of its latest archived copy (fetching that exact copy skips a redirect)."""
    cache = RAW / "slugs.json"
    if cache.exists():
        return json.loads(cache.read_text())
    found: dict[str, str] = {}
    for u, ts in json.loads(get(CDX))[1:]:
        if m := re.search(r"myplate\.gov/recipes/([a-z0-9-]+)$", u):
            found[m.group(1)] = max(found.get(m.group(1), ""), ts)
    cache.write_text(json.dumps(found))
    return found


def page(slug: str, ts: str) -> None:
    dest = RAW / "pages" / f"{slug}.html"
    if not dest.exists() and (body := get(f"https://web.archive.org/web/{ts}id_/https://www.myplate.gov/recipes/{slug}")):
        dest.write_bytes(body)
    if not dest.exists():
        return
    m = re.search(r'property="og:image" content="([^"]+)"', dest.read_text(errors="ignore"))
    if not m or "/files/styles/" not in m.group(1):
        return
    img = RAW / "photos" / f"{slug}{Path(urllib.parse.urlparse(m.group(1)).path).suffix.lower()}"
    if not img.exists() and (body := get(WAYBACK + m.group(1).replace("&amp;", "&"), tries=1)):
        if body[:4] in (b"\xff\xd8\xff\xe0", b"\xff\xd8\xff\xe1", b"\xff\xd8\xff\xdb", b"\x89PNG") or body[:3] == b"\xff\xd8\xff":
            img.write_bytes(body)


def main() -> None:
    (RAW / "pages").mkdir(parents=True, exist_ok=True)
    (RAW / "photos").mkdir(parents=True, exist_ok=True)
    todo = slugs()
    print(f"{len(todo)} recipe pages in the archive index")
    # Snack-like names first (the build only keeps snacks); the rest after, for completeness.
    from ml.build_recipes import MAIN_WORDS, SNACK_WORDS
    snackish = lambda s: bool(SNACK_WORDS.search(s.replace("-", " "))) and not MAIN_WORDS.search(s.replace("-", " "))
    order = sorted(todo, key=lambda s: not snackish(s))
    with ThreadPoolExecutor(2) as pool:  # more parallel requests make the archive refuse connections
        for i, _ in enumerate(pool.map(lambda s: page(s, todo[s]), order), 1):
            if i % 25 == 0:
                print(f"  {i}/{len(order)}", flush=True)
    print(f"pages: {len(list((RAW / 'pages').glob('*.html')))}, photos: {len(list((RAW / 'photos').iterdir()))}")


if __name__ == "__main__":
    main()
