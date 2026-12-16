"""Hardening (docs/security.md): the product-photo proxy's SSRF guards, security headers and CSP, one error shape,
input limits, rate limits, CORS, settings from the environment and the health endpoint. Fixture catalogue only."""
import io
import os
import re
import subprocess
import sys
from pathlib import Path

import httpx
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import security

FIXTURES = Path(__file__).resolve().parent / "fixtures"
BACKEND = Path(__file__).resolve().parents[1]
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 100


@pytest.fixture(scope="module")
def client():
    from app.main import app, state
    old = os.environ.get("SNACK_DATA_DIR")
    os.environ["SNACK_DATA_DIR"] = str(FIXTURES)
    try:
        with TestClient(app) as c:
            state["vision"] = None
            yield c
    finally:
        if old is None:
            os.environ.pop("SNACK_DATA_DIR")
        else:
            os.environ["SNACK_DATA_DIR"] = old


@pytest.fixture
def photo_host(monkeypatch, tmp_path):
    """Swap the proxy's HTTP client for a fake Open Food Facts: set .answer to a function of the request.
    Every request it sees is kept in .seen; the photo cache is an empty temporary folder."""
    from app import main

    class Host:
        seen: list[httpx.Request] = []
        answer = staticmethod(lambda req: httpx.Response(200, content=JPEG, headers={"content-type": "image/jpeg"}))

    host = Host()
    host.seen = []

    def handle(req):
        host.seen.append(req)
        return host.answer(req)
    monkeypatch.setattr(main, "PHOTO_CLIENT", httpx.Client(transport=httpx.MockTransport(handle), follow_redirects=False))
    monkeypatch.setattr(main, "PHOTO_CACHE", tmp_path)
    monkeypatch.setitem(main.state, "photo_host_down_until", 0)
    return host


def photo_codes(n=1):
    from app import main
    df = main.state["cat"].df
    return list(df[df["image_url"].map(main.photo_url_ok)].index[:n])


def png(img: Image.Image, fmt="PNG") -> bytes:
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


# ---------- product-photo proxy (SSRF) ----------

@pytest.mark.parametrize("url,ok", [
    ("https://images.openfoodfacts.org/images/products/003/400/022/9277/front_en.5.200.jpg", True),
    ("http://images.openfoodfacts.org/images/x.jpg", False),                  # not https
    ("https://images.openfoodfacts.org.evil.example/x.jpg", False),           # look-alike host
    ("https://evil.example/images.openfoodfacts.org/x.jpg", False),           # allowed host only in the path
    ("https://images.openfoodfacts.org@evil.example/x.jpg", False),           # user info pointing elsewhere
    ("https://user:pw@images.openfoodfacts.org/x.jpg", False),
    ("https://images.openfoodfacts.org:8443/x.jpg", False),                   # another port
    ("https://images.openfoodfacts.org:99999/x.jpg", False),                  # an invalid port
    ("https://169.254.169.254/latest/meta-data/", False),                     # cloud metadata address
    ("file:///etc/passwd", False),
    ("", False),
])
def test_only_open_food_facts_image_urls_are_allowed(url, ok):
    from app.main import photo_url_ok
    assert photo_url_ok(url) is ok


def test_photo_is_fetched_once_and_cached(client, photo_host):
    code = photo_codes()[0]
    summary = client.get(f"/api/snacks/{code}").json()
    assert summary["image_url"] == f"/api/product-photo/{code}"
    for _ in range(2):
        r = client.get(summary["image_url"])
        assert r.status_code == 200 and r.content == JPEG and r.headers["content-type"] == "image/jpeg"
    assert len(photo_host.seen) == 1


def test_a_row_with_a_foreign_photo_url_is_never_fetched(client, photo_host, monkeypatch):
    from app import main
    cat = main.state["cat"]
    for url in ("http://169.254.169.254/latest/meta-data/", "https://images.openfoodfacts.org.evil.example/x.jpg"):
        monkeypatch.setattr(cat, "get", lambda code, url=url: pd.Series({"image_url": url, "code": code}))
        assert client.get("/api/product-photo/12345678").status_code == 404
    assert photo_host.seen == []


def test_redirects_are_not_followed(client, photo_host):
    photo_host.answer = lambda req: httpx.Response(302, headers={"location": "http://127.0.0.1:8000/api/health"})
    assert client.get(f"/api/product-photo/{photo_codes()[0]}").status_code == 404
    assert len(photo_host.seen) == 1  # the redirect target was never requested


@pytest.mark.parametrize("ctype,body", [
    ("text/html", b"<html>not a photo</html>"),
    ("image/svg+xml", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),  # would run on our origin
    ("image/jpeg", b"<html>says jpeg, isn't</html>"),                     # first bytes must match the type
    ("image/webp", b"RIFF\x00\x00\x00\x00NOPE"),
])
def test_only_real_jpeg_png_or_webp_is_passed_on(client, photo_host, ctype, body):
    photo_host.answer = lambda req: httpx.Response(200, content=body, headers={"content-type": ctype})
    from app import main
    assert client.get(f"/api/product-photo/{photo_codes()[0]}").status_code == 404
    assert list(main.PHOTO_CACHE.iterdir()) == []  # nothing kept


def test_png_is_served_and_cached_as_png(client, photo_host):
    data = png(Image.new("RGB", (4, 4)))
    photo_host.answer = lambda req: httpx.Response(200, content=data, headers={"content-type": "image/png"})
    code = photo_codes()[0]
    for _ in range(2):
        r = client.get(f"/api/product-photo/{code}")
        assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == data
    assert len(photo_host.seen) == 1


def test_oversized_photos_are_cut_off(client, photo_host):
    from app import main
    code = photo_codes()[0]
    big = JPEG + b"\x00" * main.MAX_PHOTO_BYTES
    photo_host.answer = lambda req: httpx.Response(200, content=big, headers={"content-type": "image/jpeg"})  # with Content-Length
    assert client.get(f"/api/product-photo/{code}").status_code == 404
    chunks = []

    def endless():
        for _ in range(10_000):  # 640 MB if it were all read; must stop just past the 2 MB cap
            chunks.append(1)
            yield JPEG[:4] + b"\x00" * (64 * 1024 - 4)
    photo_host.answer = lambda req: httpx.Response(200, content=endless(), headers={"content-type": "image/jpeg"})  # no length
    assert client.get(f"/api/product-photo/{code}").status_code == 404
    assert len(chunks) <= main.MAX_PHOTO_BYTES // (64 * 1024) + 2
    assert list(main.PHOTO_CACHE.iterdir()) == []


def test_a_timeout_makes_a_dead_host_back_off(client, photo_host):
    def slow(req):
        raise httpx.ReadTimeout("timed out", request=req)
    photo_host.answer = slow
    assert [client.get(f"/api/product-photo/{c}").status_code for c in photo_codes(2)] == [404, 404]
    assert len(photo_host.seen) == 1  # the second photo doesn't wait on the dead host


def test_the_proxy_client_has_a_timeout_and_never_follows_redirects():
    from app import main
    c = main.PHOTO_CLIENT
    assert c.follow_redirects is False and 0 < c.timeout.connect <= 10 and 0 < c.timeout.read <= 6
    assert main.PHOTO_HOSTS == {"images.openfoodfacts.org"}


# ---------- headers ----------

def test_api_responses_carry_security_headers(client):
    for path, status in [("/api/health", 200), ("/api/snacks/1", 422), ("/api/nope", 404), ("/api/snacks/12345678", 404)]:
        r = client.get(path)
        assert r.status_code == status, path
        h = r.headers
        assert h["x-content-type-options"] == "nosniff" and h["referrer-policy"] == "no-referrer"
        assert h["x-frame-options"] == "DENY" and "frame-ancestors 'none'" in h["content-security-policy"]
        assert h["content-security-policy"] == security.API_CSP


def test_the_frontend_gets_the_app_csp(client):
    r = client.get("/home")
    assert r.headers["content-security-policy"] == security.APP_CSP
    assert "'unsafe-inline'" not in security.APP_CSP and "'unsafe-eval'" not in security.APP_CSP
    assert "script-src 'self'" in security.APP_CSP and "frame-ancestors 'none'" in security.APP_CSP


def test_vite_preview_sends_the_same_csp():
    """frontend/vite.config.ts repeats the policy for `vite preview`; the two must not drift apart."""
    config = (BACKEND.parent / "frontend" / "vite.config.ts").read_text()
    statement = re.search(r"const CSP = (.+?);\n", config, re.S).group(1)
    assert "".join(re.findall(r'"([^"]*)"', statement)) == security.APP_CSP


def test_built_index_html_has_no_inline_script():
    """script-src 'self' only works if index.html has no inline <script> (the theme script is public/theme.js)."""
    html = (BACKEND.parent / "frontend" / "index.html").read_text()
    assert all(re.search(r"\bsrc=", tag) for tag in re.findall(r"<script\b[^>]*>", html))


# ---------- one error shape, no stack traces ----------

def test_errors_have_one_shape(client):
    r = client.get("/api/nope")
    assert r.status_code == 404 and set(r.json()) == {"detail", "status"} and isinstance(r.json()["detail"], str)
    r = client.get("/api/snacks/12345678")
    assert r.json() == {"detail": "We don't have a product with barcode 12345678 yet.", "status": 404}
    r = client.get("/api/snacks", params={"q": "X" * 500})
    body = r.json()
    assert r.status_code == 422 and body["status"] == 422 and isinstance(body["detail"], str)
    assert body["errors"] == [{"field": "q", "message": "String should have at most 80 characters"}]
    assert "XXXX" not in r.text  # the rejected input is not echoed back
    r = client.post("/api/predict", content=b"{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422 and isinstance(r.json()["detail"], str)


def test_a_crash_is_a_plain_500_without_internals(client, monkeypatch):
    from app import main

    def boom(q, limit):
        raise RuntimeError("/Users/someone/secret.parquet is corrupt")
    monkeypatch.setattr(main.state["cat"], "search", boom)
    r = client.get("/api/snacks", params={"q": "apple"})
    assert r.status_code == 500 and r.json() == {"detail": security.CRASHED, "status": 500}
    assert "secret" not in r.text and "Traceback" not in r.text
    assert r.headers["x-content-type-options"] == "nosniff"


# ---------- input limits ----------

@pytest.mark.parametrize("path", ["/api/discover?sort=shuffle&seed=99999999999", "/api/picks?seed=99999999999",
                                  "/api/discover?seed=-1", "/api/snacks/abc", "/api/swaps/..%2Fetc",
                                  "/api/discover?q=" + "a" * 81, "/api/discover?saved=" + "&saved=".join(["x"] * 51)])
def test_out_of_range_query_input_is_a_422_not_a_crash(client, path):
    assert client.get(path).status_code in (404, 422)


def test_seeds_and_barcodes_in_bodies_are_bounded(client):
    assert client.post("/api/recommend", json={"seed": 2**40}).status_code == 422
    assert client.post("/api/mood", json={"text": "fine today", "seed": 2**40}).status_code == 422
    items = [{"code": "../../etc"}, {"code": "12345678"}]
    assert client.post("/api/compare", json={"items": items}).status_code == 422


def test_json_bodies_are_capped(client):
    r = client.post("/api/mood", json={"text": "a" * 100_000})
    assert r.status_code == 413 and r.json() == {"detail": security.TOO_LARGE, "status": 413}

    def chunks():  # no Content-Length: the limit counts what arrives
        for _ in range(20):
            yield b" " * 8192
    r = client.post("/api/mood", content=chunks(), headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_a_damaged_png_is_a_415_not_a_crash(client):
    """Pillow raises SyntaxError, not OSError, when a chunk after the first image data is broken."""
    noise = Image.effect_noise((400, 400), 90)
    head, first, rest = png(noise).split(b"IDAT", 2)
    r = client.post("/api/scan", files={"image": ("a.png", head + b"IDAT" + first + b"\xb5\xb5\x1d\x1d" + rest, "image/png")})
    assert r.status_code == 415


def test_a_full_avoid_list_works_everywhere(client):
    """The app sends 20 allergies plus 30 exclusions of up to 60 characters as one list."""
    avoid = [f"ingredient {i}".ljust(60, "x") for i in range(50)]
    code = photo_codes()[0]
    for path in (f"/api/snacks/{code}", f"/api/swaps/{code}", "/api/discover", "/api/lookup?q=apple"):
        assert client.get(path, params={"allergy": avoid, **({"q": "apple"} if "lookup" in path else {})}).status_code == 200, path
    image = ("w.png", png(Image.new("RGB", (64, 64), "white")), "image/png")
    r = client.post("/api/scan", files={"image": image}, data={"allergy": avoid})
    assert "couldn't find a barcode" in r.json()["detail"]  # the list was accepted, the photo has no barcode
    assert client.get("/api/discover", params={"allergy": [*avoid, "one more"]}).status_code == 422


def test_uploads_are_capped_by_size(client):
    r = client.post("/api/scan", files={"image": ("big.jpg", b"\xff\xd8\xff" + b"\x00" * (9 * 1024 * 1024), "image/jpeg")})
    assert r.status_code == 413


@pytest.mark.parametrize("name,data,ctype", [
    ("notes.txt", b"hello", "text/plain"),                                      # not declared as an image
    ("fake.png", b"%PDF-1.7 not an image", "image/png"),                       # declared, but isn't one
    ("photo.tiff", png(Image.new("RGB", (8, 8)), "TIFF"), "image/tiff"),       # an image, but not a format we take
])
def test_uploads_must_be_a_photo(client, name, data, ctype):
    r = client.post("/api/scan", files={"image": (name, data, ctype)})
    assert r.status_code == 415 and isinstance(r.json()["detail"], str)


def test_uploads_with_too_many_pixels_are_refused_before_decoding(client, monkeypatch):
    from app import main
    monkeypatch.setattr(main, "MAX_IMAGE_PIXELS", 100)
    r = client.post("/api/scan", files={"image": ("w.png", png(Image.new("RGB", (64, 64))), "image/png")})
    assert r.status_code == 413


# ---------- rate limits ----------

def test_expensive_endpoints_are_rate_limited(client, monkeypatch, photo_host):
    monkeypatch.setitem(security.LIMITS, "search", 3)
    monkeypatch.setitem(security.LIMITS, "photo", 2)
    monkeypatch.setitem(security.LIMITS, "scan", 1)
    codes = [client.get("/api/snacks", params={"q": "apple"}).status_code for _ in range(3)]
    codes.append(client.get("/api/discover", params={"q": "apple"}).status_code)  # discover shares the search bucket
    assert codes == [200, 200, 200, 429]
    r = client.get("/api/lookup", params={"q": "apple"})
    assert r.status_code == 429 and 1 <= int(r.headers["retry-after"]) <= 61 and r.json()["status"] == 429
    ranked = [client.get(p) for p in ("/api/picks", "/api/collections", "/api/snacks/12345678", "/api/swaps/apple")]
    ranked += [client.post(p, json=b) for p, b in (("/api/recommend", {}), ("/api/pantry", {"items": ["oats"]}), ("/api/mood", {"text": "fine"}),
                                                    ("/api/compare", {"items": [{"code": "12345678"}] * 2}))]
    assert {r.status_code for r in ranked} == {429}  # ranking the catalogue costs more than searching it
    assert client.get("/api/health").status_code == 200  # cheap endpoints are not limited
    code = photo_codes()[0]
    assert [client.get(f"/api/product-photo/{code}").status_code for _ in range(3)] == [200, 200, 429]
    image = ("w.png", png(Image.new("RGB", (64, 64), "white")), "image/png")
    assert [client.post("/api/scan", files={"image": image}).status_code for _ in range(2)] == [422, 429]


def test_rate_limit_windows_are_per_client_and_reset():
    lim = security.RateLimiter()
    assert [lim.check("search", "a", 2, now=0.0) for _ in range(3)] == [0, 0, 60]
    assert lim.check("search", "b", 2, now=1.0) == 0      # another client has its own count
    assert lim.check("scan", "a", 2, now=1.0) == 0        # and so does another bucket
    assert lim.check("search", "a", 2, now=60.5) == 0     # the next minute starts again


# ---------- CORS, settings, health ----------

def test_cors_allows_only_configured_origins(client):
    ask = {"access-control-request-method": "GET"}
    ok = client.options("/api/health", headers={"origin": "http://localhost:5173", **ask})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = client.options("/api/health", headers={"origin": "https://evil.example", **ask})
    assert "access-control-allow-origin" not in bad.headers
    assert "access-control-allow-origin" not in client.get("/api/health", headers={"origin": "https://evil.example"}).headers


def run_backend(code: str, env: dict) -> str:
    out = subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-2000:]
    return out.stdout


def test_the_api_starts_with_no_env_file_and_reads_settings_from_the_environment(tmp_path):
    """No .env and no SNACK_* settings: defaults apply. Then the settings come from environment variables."""
    assert not (BACKEND / ".env").exists()
    base = {k: v for k, v in os.environ.items() if not k.startswith("SNACK_")}
    code = ("from fastapi.testclient import TestClient\nfrom app.main import app\nfrom app import security\n"
            "with TestClient(app) as c: print(c.get('/api/health').status_code, security.CORS_ORIGINS, security.LIMITS)")
    out = run_backend(code, {**base, "SNACK_DATA_DIR": str(FIXTURES)})
    assert "200 ['http://localhost:5173', 'http://127.0.0.1:5173'] {'scan': 20, 'search': 120, 'photo': 600}" in out
    out = run_backend(code, {**base, "SNACK_DATA_DIR": str(FIXTURES), "SNACK_CORS_ORIGINS": "https://snack.example/, https://b.example",
                             "SNACK_RATE_LIMIT_SCAN": "5"})
    assert "['https://snack.example', 'https://b.example']" in out and "'scan': 5" in out


def test_env_example_lists_every_setting_without_values():
    example = (BACKEND / ".env.example").read_text()
    used = set(re.findall(r"[\"'](SNACK_[A-Z_]+)[\"']", "".join(p.read_text() for p in (BACKEND / "app").glob("*.py"))))
    listed = dict(re.findall(r"^(SNACK_[A-Z_]+)=(.*)$", example, re.M))
    assert used == set(listed), used ^ set(listed)
    assert all(v == "" for v in listed.values())  # documented, not set: defaults live in the code


def test_health_says_only_that_it_is_up(client):
    r = client.get("/api/health").json()
    assert set(r) == {"status", "products", "whole_foods"} and r["status"] == "ok"
    assert not re.search(r"version|path|/Users|\d+\.\d+\.\d+", str(r))
