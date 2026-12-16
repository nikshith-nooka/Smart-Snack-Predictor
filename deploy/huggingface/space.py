"""Runs the Smart Snack API (app/main.py, unchanged) on a free Hugging Face ZeroGPU Space. See README.md here.

Hugging Face starts this file. Gradio's server is what its free plan runs; this passes /api/* to the FastAPI app and
lets the photo recogniser use the GPU. Anywhere else the GPU parts do nothing and the recogniser runs on the CPU.
"""
import asyncio
import contextvars
import hmac
import logging
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("GRADIO_ANALYTICS_ENABLED", "False")
os.environ["GRADIO_SSR_MODE"] = "False"

import spaces  # before torch: it stands in for the GPU outside @spaces.GPU functions
import gradio as gr
import torch
from fastapi.responses import HTMLResponse
from huggingface_hub import snapshot_download

from app.main import app as api, state
from app.vision import PhotoRecognizer
from ml.download_vision import MODEL, MODEL_FILES, MODEL_REV

SITE = "https://smartsnack.nikshith.cv"
SECRET = os.environ.get("SNACK_PROXY_SECRET", "")  # shared with cloudflare/worker.js; empty when run locally
GPU_WAIT = 12  # seconds to wait for a free GPU before using the CPU, which takes about a second
log = logging.getLogger("snack")

weights = Path(snapshot_download(MODEL, revision=MODEL_REV, allow_patterns=MODEL_FILES))


class SpaceRecognizer(PhotoRecognizer):
    """The same recogniser, with the photo part on the GPU and the CPU as the fallback (queue, daily limit)."""

    def __init__(self, path):
        super().__init__(path)
        self.pool = ThreadPoolExecutor(4)

    def embed(self, images):
        pixels = self.processor(images=[im.convert("RGB") for im in images], return_tensors="pt")["pixel_values"]
        if gpu_model is not None:
            try:
                return self.pool.submit(contextvars.copy_context().run, embed_on_gpu, pixels).result(timeout=GPU_WAIT)
            except Exception as exc:
                log.warning("GPU not available (%s), using the CPU", type(exc).__name__)
        return unit(self.model, pixels)


def unit(model, pixels):
    with torch.no_grad():
        e = model.get_image_features(pixel_values=pixels).pooler_output
        return (e / e.norm(dim=-1, keepdim=True)).cpu().numpy()


@spaces.GPU(duration=5)
def embed_on_gpu(pixels):
    return unit(gpu_model, pixels.to("cuda"))


recognizer = SpaceRecognizer(weights)
gpu_model = None
if torch.cuda.is_available():
    from transformers import SiglipModel
    gpu_model = SiglipModel.from_pretrained(weights).eval().to("cuda")


class Front:
    """/api/* goes to the snack API, and only from the website: it sends the secret and an anonymous visitor id, so
    the per-visitor limits work behind it. Gradio's own routes (uploads and so on) are closed."""

    def __init__(self, inner):
        self.inner = inner

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            if scope["type"] == "lifespan":
                return await self.inner(scope, receive, send)
            return
        path, headers = scope["path"], dict(scope["headers"])
        if path.startswith("/api/"):
            if SECRET and not hmac.compare_digest(headers.get(b"x-snack-secret", b""), SECRET.encode()):
                return await plain(send, 403, b"Open " + SITE.encode())
            visitor = headers.get(b"x-snack-visitor")
            if SECRET and visitor:
                scope = {**scope, "client": (visitor.decode("latin-1")[:64], 0)}

            async def marked(message):  # tells the worker this answer is ours, not Hugging Face's "starting" page
                if message["type"] == "http.response.start":
                    message = {**message, "headers": [*message.get("headers", []), (b"x-snack-api", b"1")]}
                await send(message)
            return await api(scope, receive, marked)
        if path in ("/", "/gradio_api/startup-events"):
            return await self.inner(scope, receive, send)
        await plain(send, 404, b"Not found")


async def plain(send, status, body):
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"text/plain")]})
    await send({"type": "http.response.body", "body": body})


server = gr.Server(docs_url=None, redoc_url=None, openapi_url=None)


@server.get("/", response_class=HTMLResponse)
def home():
    return f"""<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Smart Snack API</title>
<body style="font:16px/1.5 system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Smart Snack</h1>
<p>This is the service behind the app. <a href="{SITE}" target="_blank" rel="noopener">Open Smart Snack</a>.</p>
<p>Product data © Open Food Facts contributors, ODbL 1.0. USDA FoodData Central, public domain.</p></body></html>"""


async def load():
    await api.router.lifespan_context(api).__aenter__()  # a FastAPI app inside another doesn't get its own start-up
    if "cat" not in state:
        raise SystemExit("The snack data did not load; see the log above.")
    state["vision"] = recognizer

asyncio.run(load())
server.add_middleware(Front)
if __name__ == "__main__":
    server.launch(ssr_mode=False, show_error=False, server_name="0.0.0.0" if os.environ.get("SPACE_ID") else "127.0.0.1")
