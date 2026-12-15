"""Logs as JSON lines on stdout, standard library only. Nothing personal goes in: no client address, no query
string, no request body. A request line names the endpoint function, never the path a user typed."""
import json
import logging
import sys
from datetime import datetime, timezone

# Fields a log call may add through `extra=`; anything else is dropped, so a stray value can't leak into the logs.
FIELDS = ("method", "endpoint", "status", "ms")


class JsonLines(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        line = {"time": datetime.fromtimestamp(record.created, timezone.utc).isoformat(timespec="milliseconds"),
                "level": record.levelname.lower(), "logger": record.name, "message": record.getMessage()}
        line.update({k: getattr(record, k) for k in FIELDS if hasattr(record, k)})
        if record.exc_info:
            line["error"] = self.formatException(record.exc_info)
        return json.dumps(line, default=str)


def setup(level: int = logging.INFO):
    """One stdout handler on the root logger; uvicorn's loggers hand their records to it. Uvicorn's access log is
    switched off even without --no-access-log, because its lines carry the query string (diet, allergies, snack ids);
    Guard in security.py writes a request line without it."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonLines())
    logging.basicConfig(level=level, handlers=[handler], force=True)
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers.clear()
        logging.getLogger(name).propagate = True
    logging.getLogger("uvicorn.access").disabled = True
    for name in ("httpx", "httpx2"):  # their INFO line is every full URL, query string included (httpx2: TestClient)
        logging.getLogger(name).setLevel(logging.WARNING)
