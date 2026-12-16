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

**Domain:** the `smartsnack` DNS record must be **Proxied** in Cloudflare; the site is attached to `smartsnack.nikshith.cv/*`.

**Undo a bad release:** `npx wrangler@4 rollback --name nikshith-smartsnack`.
