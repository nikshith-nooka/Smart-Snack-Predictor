# syntax=docker/dockerfile:1
# Smart Snack Predictor API. Build from backend/:
#   docker build -t smart-snack-api .                     # API, models and barcode reading
#   docker build -t smart-snack-api --build-arg VISION=1 . # plus the photo recogniser (torch CPU, ~0.8 GB weights)
# Data: the processed catalogue (data/processed/*.parquet) is gitignored. When it exists in the build context it is
# copied in; when it doesn't, the API starts "degraded" (503) until a folder is mounted and SNACK_DATA_DIR points
# at it. See docs/deploy.md.
ARG PYTHON=python:3.12.16-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

FROM ${PYTHON} AS build
ARG VISION=0
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PATH=/venv/bin:$PATH
RUN python -m venv /venv
WORKDIR /src
COPY requirements.txt requirements-vision.txt ./
RUN pip install -r requirements.txt \
 && if [ "$VISION" = 1 ]; then pip install --extra-index-url https://download.pytorch.org/whl/cpu -r requirements-vision.txt; fi \
 && find /venv -type d -name tests -prune -exec rm -r {} +   # the libraries' own test suites, ~110 MB
# The recogniser's weights, pinned to one revision, fetched by the same script as a local install.
COPY ml/ ml/
RUN mkdir -p models && if [ "$VISION" = 1 ]; then python -m ml.download_vision; fi
# "dat[a]" matches nothing when data/ is absent, so this copies the catalogue when it is there and never fails.
COPY requirements.txt dat[a] /stage/data/
RUN rm /stage/data/requirements.txt && mkdir -p /stage/data/processed /stage/data/photo_cache

FROM ${PYTHON}
# Debian security fixes released after the base image (Trivy fails the build on fixable HIGH/CRITICAL).
# uid 1000: Hugging Face Spaces runs containers as this user.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get clean && rm -r /var/lib/apt/lists/* \
 && useradd --uid 1000 --no-create-home --shell /usr/sbin/nologin app
ENV PATH=/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=7860
WORKDIR /app
COPY --from=build /venv /venv
COPY recipes/ recipes/
COPY models/*.joblib models/
COPY --from=build /src/models/ models/
COPY --from=build /stage/data/ data/
COPY app/ app/
# Code, models and data stay root-owned and read-only; only the product-photo cache is writable.
RUN chown app data/photo_cache
USER app
EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT', '7860'), timeout=4)"]
# --no-access-log: uvicorn's access lines carry query strings (diet, allergies); the app logs JSON lines without them.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"${PORT:-7860}\" --no-access-log"]
