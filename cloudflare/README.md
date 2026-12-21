# Publishing the website to Cloudflare

The live site is https://smartsnack.nikshith.cv, a Cloudflare Worker named `nikshith-smartsnack`. From `frontend/`:

```bash
npm install
npx wrangler@4 login     # once per computer, opens the browser
npm run deploy
```

`deploy` builds the app, prepares `.cloudflare/` and publishes it. Pushing to GitHub does not publish anything. The Python API is separate: [deploy/huggingface](../deploy/huggingface/README.md).

| File | What it does |
|---|---|
| `prepare.mjs` | Copies `frontend/dist`, writes the security and cache headers and the Wrangler settings, including the API's address |
| `worker.js` | Passes `/api/*` to the API without cookies or the visitor's address, keeps photos in Cloudflare's cache, and says "waking up" while the API starts |
| `account.js` | `/api/auth/*` (sign-up, log-in, log-out, me, delete account) and `/api/history`, on D1 |
| `migrations/` | The D1 schema, applied with `wrangler d1 migrations apply` |
| `dev.mjs`, `worker.test.mjs` | Local server and tests (Miniflare + local D1) |
| `live.test.mjs`, `test-helpers.mjs` | The same security checks against the live site (`LIVE_URL`), and what both test files share |

**Accounts database (once):** accounts and saved history live in Cloudflare D1. Create it, put its id in `D1_ID` at the top of `prepare.mjs`, then create the tables from the committed migrations:

```bash
npx wrangler@4 d1 create smartsnack                    # prints the database_id: paste it into D1_ID
npm run build && node ../cloudflare/prepare.mjs         # in frontend/: writes .cloudflare/wrangler.json with the D1 binding
npx wrangler@4 d1 migrations apply smartsnack --remote --config ../.cloudflare/wrangler.json
npm run deploy                                          # tables first, then the Worker that uses them
```

New migrations go in `migrations/NNNN_name.sql` and are applied with the same command. No secrets are needed for accounts. If a secret is ever needed, set it with `npx wrangler@4 secret put NAME`, never in a file.

**Local and tests:** `npm ci && npm test` runs the Worker in Miniflare against a local D1 built from `migrations/`. `LIVE_URL=https://smartsnack.nikshith.cv npm run test:live` runs the checks that are visible over HTTP (cookie flags, isolation between users, CSRF, validation, SQL as text, log-in answers and limit, log-out, delete account) against a deployed site, with two throwaway accounts it deletes at the end; run it at most once per 15 minutes from one address. `API_URL=http://127.0.0.1:8000 node dev.mjs` serves the same Worker at http://127.0.0.1:8788 for `npm run dev` and Playwright.

**Backup (by hand, no schedule):** export the accounts database to a folder outside every repository, because the file holds emails and password hashes; never commit it.

```bash
npx wrangler@4 d1 export smartsnack --remote --output ~/code/nikshith/_backups/smartsnack-$(date +%F).sql
```

Restore into a new database with `npx wrangler@4 d1 execute <db> --remote --file <that file>`. The schema itself always comes from `migrations/` in git.

**Speech model route:** `GET /api/ml/hf/onnx-community/whisper-tiny.en/resolve/…` and `GET /api/ml/cdn/npm/onnxruntime-web@<version>/dist/ort-wasm-…` fetch the journal's voice model and ONNX Runtime, keep them a month in Cloudflare's cache, and answer 404 for any other path.

**Domain:** the `smartsnack` DNS record must be **Proxied** in Cloudflare; the site is attached to `smartsnack.nikshith.cv/*`.

**Undo a bad release:** `npx wrangler@4 rollback --name nikshith-smartsnack`.
