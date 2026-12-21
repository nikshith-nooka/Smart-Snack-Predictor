# Deploying

The live app is **https://smartsnack.nikshith.cv**. It runs on free plans that need no card:

- **Cloudflare** (free plan) serves the pages and passes `/api/*` on: [`cloudflare/`](../cloudflare/README.md).
- **Hugging Face** (free ZeroGPU Space) runs the Python API: [`deploy/huggingface/`](../deploy/huggingface/README.md).

Pushing to GitHub publishes nothing. Both are published by hand with the commands in those two folders.

## What the hosted version sees

With an account, Cloudflare D1 keeps your name, email, a salted password hash, hashed session tokens and your suggestion history; deleting the account deletes them. The log, journal, saved snacks and settings stay in the browser. To answer, the service needs your diet, allergies, things you'd rather skip, goals, pantry, what you search or crave, the ids of snacks you saved, opened, logged or marked "not for me", journal text and scanned photos, so these pass through Cloudflare and Hugging Face with each request. The API keeps and logs none of it; the two hosts have their own logs. Hugging Face gets a scrambled visitor id for the request limits, not your address. The journal's microphone button runs a Whisper tiny speech model inside your browser: the audio never leaves your device. The model files (about 41 MB) are downloaded once through the Worker's `/api/ml/` route, which fetches only that model from Hugging Face and ONNX Runtime from jsDelivr. To keep everything else on your own computer, run the app locally (README).

## Other ways to host it

The steps below are older alternatives that the live app doesn't use. A Docker Space now needs a paid Hugging Face plan, and Fly.io needs a card.

This section lists the exact steps for a manual deploy:

- the **frontend** as a static site on **GitHub Pages**, at `https://nikshith-nooka.github.io/Smart-Snack-Predictor/`;
- the **API** as a Docker container on **Hugging Face Spaces**, or on **Fly.io** as the alternative.

Steps marked **You** need an account, a token or a click in a web page, so only the owner can do them. No token belongs in this repository: keep them in the host's own settings or in your local CLI login.

## What gets built

| Piece | File | Notes |
|---|---|---|
| API image | `backend/Dockerfile` | Python 3.12 slim (pinned by digest), multi-stage, runs as uid 1000, listens on `PORT` (default 7860), `HEALTHCHECK` on `/api/health`, uvicorn with `--no-access-log`. About 1.07 GB on disk (278 MB compressed). Uses about 1.8 GB of memory once the full catalogue is loaded, and takes about 15 s to start. |
| Photo recogniser (optional) | `--build-arg VISION=1` | Adds torch (CPU), transformers and the SigLIP weights, fetched at build time by `python -m ml.download_vision` (pinned revision). Without it, a photo scan reads barcodes only. |
| Web image (local only) | `frontend/Dockerfile`, `frontend/nginx.conf` | The built app on `nginx-unprivileged`. Used by `docker-compose.yml`. Pages does not need it. |
| Fly.io config | `deploy/fly.toml` | Committed but unused. |

### The data files

The processed catalogue is not in git (it is 64 MB, built from about 2.7 GB of downloads). The API needs three files: `snacks.parquet`, `whole_foods.parquet` and `dishes.parquet`. The trained models and the recipe base are committed and always go into the image.

- When `backend/data/processed/` exists on the machine that builds the image, `docker build` copies those three files in (see `backend/.dockerignore`).
- When it doesn't, the image still builds. The API then starts **degraded**: `/api/health` answers 503 `{"status": "degraded"}`, every other `/api/*` route answers 503, the container's health check fails, and the log names the missing file. Mount a folder that has the files and set `SNACK_DATA_DIR` to it, or rebuild with the files present.
- To make the files: follow "Run it" in the README (`python -m ml.download`, `ml.build_dataset`, `ml.build_recipes`, about 10 minutes plus the download).

## Environment variables

All are optional. The API starts with none of them set.

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `PORT` | API container | `7860` | Port uvicorn listens on. |
| `SNACK_CORS_ORIGINS` | API | `http://localhost:5173,http://127.0.0.1:5173` | Origins allowed to call the API from a browser. **Set it to the Pages origin** when the frontend is on Pages: `https://nikshith-nooka.github.io` (scheme and host only: no path, no trailing slash). Comma-separate several. |
| `SNACK_DATA_DIR` | API | `backend/data/processed` | Folder with the three parquet files. |
| `SNACK_WARM_VISION` | API | off | `1` loads the photo recogniser at startup (VISION=1 images only). |
| `SNACK_RATE_LIMIT_SCAN`, `_SEARCH`, `_PHOTO` | API | 20, 120, 600 | Requests per minute per client address. |
| `BASE_PATH` | frontend build | `/` | Sub-path the app is served from. Pages: `/Smart-Snack-Predictor/`. |
| `VITE_API_URL` | frontend build | empty (same origin) | The API's origin, e.g. `https://<user>-smart-snack-api.hf.space`. It is also added to the page's Content Security Policy (`connect-src`, `img-src`). |

## 1. API on Hugging Face Spaces (Docker)

1. **You:** create a Hugging Face account, then a new Space: SDK **Docker**, template **Blank**, hardware **CPU basic** (free, 16 GB of memory, enough for the 1.8 GB the API uses). Name it, for example, `smart-snack-api`. A Space is its own git repository.
2. **You:** create a write token at https://huggingface.co/settings/tokens. Use it only as the git password when you push, or with `hf auth login`. Never put it in this repository.
3. Put the API into the Space repository. Spaces builds the `Dockerfile` at the root of the Space repository, so copy the contents of `backend/` there, not the whole project:

   ```bash
   git clone https://huggingface.co/spaces/<user>/smart-snack-api space
   cd space
   cp -R ../Smart-Snack-Predictor/backend/{Dockerfile,.dockerignore,requirements.txt,requirements-vision.txt,app,recipes} .
   mkdir -p ml models data/processed
   cp ../Smart-Snack-Predictor/backend/ml/{__init__.py,download_vision.py} ml/
   cp ../Smart-Snack-Predictor/backend/models/*.joblib models/     # not models/siglip: VISION=1 downloads it
   cp ../Smart-Snack-Predictor/backend/data/processed/{snacks,whole_foods,dishes}.parquet data/processed/
   ```

4. The data files: `snacks.parquet` is 64 MB, and Hugging Face requires large files to go through Git LFS or Xet. Track the parquet files before the first commit:

   ```bash
   git lfs install
   git lfs track "*.parquet"
   git add .gitattributes
   ```

   Open Food Facts data is ODbL: `snacks.parquet` is a derivative database under the same licence, so a public Space may publish it with attribution (README below). USDA data is public domain.
5. Replace the Space's `README.md` with this front-matter, then a short description:

   ```markdown
   ---
   title: Smart Snack API
   colorFrom: green
   colorTo: yellow
   sdk: docker
   app_port: 7860
   pinned: false
   ---

   API for Smart Snack Predictor (https://github.com/nikshith-nooka/Smart-Snack-Predictor).
   Product data © Open Food Facts contributors, ODbL 1.0. USDA FoodData Central, public domain.
   ```

   `app_port: 7860` matches the image's default `PORT`. Spaces runs the container as uid 1000, which is the image's own user.
6. **You:** in the Space's Settings → Variables, add `SNACK_CORS_ORIGINS` = `https://nikshith-nooka.github.io`. It is not a secret, so a variable is enough. (Optional: `SNACK_WARM_VISION` = `1` with a VISION=1 build. Spaces passes no build args, so for the recogniser change `ARG VISION=0` to `ARG VISION=1` in the Space's copy of the Dockerfile.)
7. `git add . && git commit -m "Smart Snack API" && git push`. The Space builds the image, which takes a few minutes, then starts it.
8. Check it: `curl https://<user>-smart-snack-api.hf.space/api/health` should answer `{"status":"ok","products":354052,...}`. A 503 with `"degraded"` means the parquet files are missing (check that LFS uploaded them, not pointer files).

A free Space sleeps after 48 hours without visits. The first request after that waits for the container to start (about 15 s plus Hugging Face's own start-up).

## 2. Frontend on GitHub Pages

1. Build with the sub-path and the API's address:

   ```bash
   cd frontend
   npm ci
   BASE_PATH=/Smart-Snack-Predictor/ VITE_API_URL=https://<user>-smart-snack-api.hf.space npm run build
   cp dist/index.html dist/404.html   # Pages serves 404.html for /Smart-Snack-Predictor/home and other app routes
   touch dist/.nojekyll
   ```

   To check the build first: `BASE_PATH=/Smart-Snack-Predictor/ npm run preview`, then open `http://localhost:4173/Smart-Snack-Predictor/`. Preview needs the same `BASE_PATH` as the build. Leave `VITE_API_URL` out for this check, so preview's proxy reaches a local API on port 8000 (or set `API_URL`).
2. **You:** publish `dist/` to a `gh-pages` branch, for example with `npx gh-pages -d dist --dotfiles` (it pushes with your own git login). Then in the repository's Settings → Pages, choose "Deploy from a branch", branch `gh-pages`, folder `/`. This branch holds only built files. Do not merge it into `main` or `dev`.
3. Make sure the API has `SNACK_CORS_ORIGINS=https://nikshith-nooka.github.io` (step 1.6). Without it, the browser blocks every API call and the app shows "We couldn't reach the snack service".
4. Open `https://nikshith-nooka.github.io/Smart-Snack-Predictor/`. The service worker, install prompt and offline pages work under the sub-path (scope `/Smart-Snack-Predictor/`).

Pages sends no custom headers. The build puts the Content Security Policy in a `<meta>` tag, including the API origin, so the policy still holds. `frame-ancestors` and `X-Frame-Options` can't be set on Pages, so another site could frame the app there. The app has no server-side account, so this is a small risk.

## 3. Alternative: API on Fly.io

`deploy/fly.toml` is ready but nothing uses it.

1. **You:** create a Fly.io account (a card is required) and install `flyctl`. Run `fly auth login`. The token stays in your local flyctl config, never in the repository.
2. **You:** `fly apps create <name>`, then set `app = "<name>"` in `deploy/fly.toml`. Change `primary_region` if you like (`fly platform regions`).
3. Build the catalogue locally first (README, "Run it"). Fly builds from `backend/` on your machine, so `data/processed` goes into the image.
4. From the repository root: `fly deploy --config deploy/fly.toml backend`. To check the build without deploying, add `--build-only` first.
5. `SNACK_CORS_ORIGINS` is set in `fly.toml` (`[env]`). The VM has 2 GB of memory, because the API uses about 1.8 GB. Machines stop when idle and start on the next request, which then waits about 15 s.
6. Then set `VITE_API_URL=https://<name>.fly.dev` in the Pages build (section 2).

## Before going live

- Rate limits are counted per client address inside the process. Behind the Spaces or Fly proxy, every client may share the proxy's address, so the limits act as a shared cap. Add the host's own limits if traffic grows (docs/security.md).
- The product-photo proxy fetches from `images.openfoodfacts.org` with a 10 s connect timeout and a 6 s read timeout. The page shows a placeholder until a photo arrives; when Open Food Facts cannot be reached, the photo stays a placeholder and the proxy waits 60 s before trying again.
- TLS and HSTS come from the host (`*.hf.space`, `*.fly.dev` and `github.io` are HTTPS only).

## Local containers

```bash
docker compose up --build        # API on http://localhost:7860, app on http://localhost:8080
docker compose down
```

No `.env` is needed. The app is built with `VITE_API_URL=http://localhost:7860` and calls the API cross-origin (the API allows `http://localhost:8080`), the same way a Pages build calls a hosted API. Without `backend/data/processed`, the API starts degraded, as described above.
