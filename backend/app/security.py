"""Guards every request goes through: settings from the environment, rate limits, request body limits, security
headers and one error shape. Standard library only. See docs/security.md for the threat model behind each one."""
import json
import logging
import math
import os
import threading
import time

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger("snack")


def env_int(name: str, default: int) -> int:
    value = os.environ.get(name, "").strip()
    return int(value) if value else default


# Settings. Every one has a default, so the API starts with no environment variables and no .env file.
# Origins allowed to call the API from another origin. The dev and preview servers proxy /api, so the app itself
# never needs CORS; this is for a frontend hosted elsewhere.
CORS_ORIGINS = [o.strip().rstrip("/") for o in
                (os.environ.get("SNACK_CORS_ORIGINS") or "http://localhost:5173,http://127.0.0.1:5173").split(",") if o.strip()]
# Requests per minute per client address. "search" covers every endpoint that searches or ranks the catalogue.
LIMITS = {"scan": env_int("SNACK_RATE_LIMIT_SCAN", 20), "search": env_int("SNACK_RATE_LIMIT_SEARCH", 120),
          "photo": env_int("SNACK_RATE_LIMIT_PHOTO", 600)}
WINDOW = 60
# Request bodies: a photo (8 MB, checked again by /api/scan) plus form overhead; everything else is small JSON.
MAX_UPLOAD_BODY = 8 * 1024 * 1024 + 64 * 1024
MAX_JSON_BODY = 64 * 1024

# Content Security Policy for the built frontend (also set by `vite preview` in frontend/vite.config.ts; a test
# keeps the two equal). No inline scripts or styles, no other origins: photos come through /api/product-photo.
# 'wasm-unsafe-eval' lets the journal's voice input run its speech model (WebAssembly); it allows no JavaScript eval.
APP_CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; "
           "connect-src 'self'; worker-src 'self'; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; "
           "base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
API_CSP = "default-src 'none'; frame-ancestors 'none'"
DOCS_CSP = "frame-ancestors 'none'"  # /docs loads Swagger UI from a CDN with an inline script
HEADERS = [(b"x-content-type-options", b"nosniff"), (b"referrer-policy", b"no-referrer"), (b"x-frame-options", b"DENY")]

INVALID = "Something in that request was not accepted. Check it and try again."
CRASHED = "Something went wrong on our side. Please try again."
TOO_LARGE = "That request is too large."


def error_body(status: int, message: str, errors: list | None = None) -> dict:
    """The one error shape: {"detail": message for a person, "status": code, "errors": [{field, message}] for 422}."""
    return {"detail": message, "status": status, **({"errors": errors} if errors else {})}


class RateLimiter:
    """Fixed one-minute windows per (bucket, client address).
    ponytail: in-process, so each worker counts on its own and a reverse proxy makes every client one address;
    move to the proxy or a shared store when the API runs as several processes behind one."""

    def __init__(self):
        self.hits: dict[tuple[str, str], tuple[int, int]] = {}
        self.lock = threading.Lock()

    def check(self, bucket: str, client: str, limit: int, now: float | None = None) -> int:
        """0 when the request may go ahead, otherwise the seconds until the window resets."""
        now = time.monotonic() if now is None else now
        window = int(now // WINDOW)
        with self.lock:
            if len(self.hits) > 10_000:  # keep memory bounded: forget clients from earlier windows
                self.hits = {k: v for k, v in self.hits.items() if v[0] == window}
            w, n = self.hits.get((bucket, client), (window, 0))
            n = n if w == window else 0
            if n >= limit:
                return max(1, math.ceil(WINDOW - now % WINDOW))
            self.hits[(bucket, client)] = (window, n + 1)
            return 0


limiter = RateLimiter()


def rate_limit(bucket: str):
    """FastAPI dependency: 429 with Retry-After once a client goes over LIMITS[bucket] in a minute."""
    def check(request: Request):
        wait = limiter.check(bucket, request.client.host if request.client else "unknown", LIMITS[bucket])
        if wait:
            raise HTTPException(429, "Too many requests. Please wait a moment and try again.", headers={"Retry-After": str(wait)})
    return check


async def send_json(send, status: int, body: dict):
    await send({"type": "http.response.start", "status": status,
                "headers": [(b"content-type", b"application/json")]})
    await send({"type": "http.response.body", "body": json.dumps(body).encode()})


class Guard:
    """Outermost ASGI middleware: security headers on every response, request body limits, a plain 500 (logged
    here, never a stack trace in the response) for anything unexpected, and one log line per request: method,
    endpoint function, status and time. No path, query string or client address, so nothing personal is logged."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        csp = API_CSP if path.startswith("/api/") else DOCS_CSP if path in ("/docs", "/redoc") else APP_CSP
        started, status, began = False, 500, time.perf_counter()

        async def send_secured(message):
            nonlocal started, status
            if message["type"] == "http.response.start":
                started, status = True, message["status"]
                message = {**message, "headers": [*message.get("headers", []), *HEADERS,
                                                  (b"content-security-policy", csp.encode())]}
            await send(message)

        limit = MAX_UPLOAD_BODY if path == "/api/scan" else MAX_JSON_BODY
        length = dict(scope["headers"]).get(b"content-length", b"")
        if length.isdigit() and int(length) > limit:
            return await send_json(send_secured, 413, error_body(413, TOO_LARGE))
        seen = 0

        async def receive_limited():
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:  # no or a false Content-Length: count what actually arrives
                raise HTTPException(413, TOO_LARGE)
            return message

        try:
            await self.app(scope, receive_limited, send_secured)
        except HTTPException as exc:  # the body limit, hit outside a route's own error handling
            if not started:
                await send_json(send_secured, exc.status_code, error_body(exc.status_code, str(exc.detail)))
        except Exception:
            log.exception("Unhandled error on %s %s", scope["method"], endpoint_name(scope))
            if not started:
                await send_json(send_secured, 500, error_body(500, CRASHED))
        finally:
            log.info("request", extra={"method": scope["method"], "endpoint": endpoint_name(scope), "status": status,
                                       "ms": round(1000 * (time.perf_counter() - began), 1)})


def endpoint_name(scope) -> str:
    """The route's function name (e.g. snack_detail), or the mount name for static files; never the raw path."""
    endpoint = scope.get("endpoint")
    return getattr(endpoint, "__name__", None) or type(endpoint).__name__ if endpoint else "none"


def install_error_handlers(app):
    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        message = exc.detail if isinstance(exc.detail, str) else INVALID
        return JSONResponse(error_body(exc.status_code, message), exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, exc: RequestValidationError):
        # Field and reason only: the rejected input is not echoed back.
        errors = [{"field": ".".join(str(p) for p in e["loc"][1:]) or str(e["loc"][0]), "message": e["msg"]}
                  for e in exc.errors()[:20]]
        return JSONResponse(error_body(422, INVALID, errors), 422)
