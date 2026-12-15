"""Operations: JSON log lines without personal data, a degraded start when the data is missing, and swap numbers
shown with enough precision to agree with their percentages."""
import json
import os
import subprocess
import sys
from pathlib import Path

from app.catalogue import _num, swap_why

FIXTURES = Path(__file__).resolve().parent / "fixtures"
BACKEND = Path(__file__).resolve().parents[1]
CLIENT = ("from fastapi.testclient import TestClient\nfrom app.main import app\n"
          "with TestClient(app) as c:\n"
          "    for url in ('/api/health', '/api/snacks?q=crisps&limit=2', '/api/discover?diet=Vegan&allergy=peanuts'):\n"
          "        r = c.get(url); print('RESULT', r.status_code, r.text)\n")


def run(data_dir: Path) -> tuple[list[str], list[dict]]:
    env = {**{k: v for k, v in os.environ.items() if not k.startswith("SNACK_")}, "SNACK_DATA_DIR": str(data_dir)}
    out = subprocess.run([sys.executable, "-c", CLIENT], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr[-2000:]
    lines = out.stdout.splitlines()
    return [l for l in lines if l.startswith("RESULT")], [json.loads(l) for l in lines if l.startswith("{")]


def test_log_lines_are_json_without_query_strings_or_paths():
    results, logs = run(FIXTURES)
    assert [r.split()[1] for r in results] == ["200", "200", "200"]
    requests = [l for l in logs if l["message"] == "request"]
    assert [(l["method"], l["endpoint"], l["status"]) for l in requests] == [
        ("GET", "health", 200), ("GET", "search", 200), ("GET", "discover", 200)]
    assert all(isinstance(l["ms"], float) and l["time"].endswith("+00:00") for l in requests)
    text = json.dumps(logs)
    assert "Vegan" not in text and "peanuts" not in text and "crisps" not in text and "testclient" not in text
    assert any(l["message"].startswith("Loaded ") for l in logs)


def test_missing_data_starts_degraded_with_a_clear_error(tmp_path):
    results, logs = run(tmp_path)
    health, search, discover = (r.split(" ", 2) for r in results)
    assert health[1] == "503" and json.loads(health[2])["status"] == "degraded"
    assert search[1] == discover[1] == "503"
    assert json.loads(search[2]) == {"detail": "The snack service has no data loaded yet. Please try again later.",
                                     "status": 503}
    errors = [l for l in logs if l["level"] == "error"]
    assert len(errors) == 1 and "SNACK_DATA_DIR" in errors[0]["message"] and "snacks.parquet" in errors[0]["error"]


def test_small_amounts_keep_enough_precision():
    assert [_num(v, "g") for v in (0, 0.004, 0.04, 0.456, 1.04, 12.3)] == ["0", "<0.01", "0.04", "0.46", "1", "12"]
    assert _num(99.6, "kcal") == "100"
    # The V2.5 report: 96% less salt read next to "Salt 0 g vs 1 g". The facts keep two decimals for the app.
    why = swap_why({"salt": 1.0, "sugars": 0.0}, "D", {"salt": 0.04, "sugars": 0.05}, "B")
    salt = next(f for f in why["facts"] if f["nutrient"] == "salt")
    assert (salt["this"], salt["swap"], salt["text"]) == (1.0, 0.04, "96% less salt")


def test_photo_scans_run_off_the_event_loop():
    """The recogniser takes seconds on its first load; on the event loop that would stall every other request."""
    import inspect
    from app import main
    assert not inspect.iscoroutinefunction(main.scan)


def test_snack_vision_off_leaves_scans_to_barcodes(monkeypatch):
    from app import main
    monkeypatch.setenv("SNACK_VISION", "off")
    monkeypatch.delitem(main.state, "vision", raising=False)
    try:
        assert main.recogniser() is None
    finally:
        main.state.pop("vision", None)  # the next caller loads it as configured
