// The Cloudflare side of the site, locally: worker.js in workerd with a fresh in-memory D1 built from migrations/.
// /api/auth/* and /api/history are answered here; every other /api/* goes on to the Python API at API_URL.
// Used by the end-to-end tests (frontend/playwright.config.ts) and for trying accounts in development:
//   API_URL=http://127.0.0.1:8000 PORT=8788 node dev.mjs     then run the frontend with API_URL=http://127.0.0.1:8788
import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare } from 'miniflare';

const mf = new Miniflare({
  modules: true, scriptPath: 'worker.js', modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
  compatibilityDate: '2026-07-01', // Miniflare 4's workerd (July 2026) refuses later dates
  d1Databases: ['DB'],
  // SITE_ORIGINS: the dev server's address, which proxies /api here (production allows only its own origin).
  bindings: { API: process.env.API_URL || 'http://127.0.0.1:8000', SNACK_PROXY_SECRET: '', SITE_ORIGINS: process.env.SITE_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173' },
  host: '127.0.0.1', port: Number(process.env.PORT) || 8788,
  // Stands in for the Hugging Face wrapper (deploy/huggingface/space.py), which marks every API answer with
  // X-Snack-Api; without the mark the Worker reads the answer as "the Space is still waking up".
  outboundService: async req => {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, body: req.body, duplex: 'half', redirect: 'manual' });
    const headers = new Headers(res.headers);
    headers.set('X-Snack-Api', '1');
    return new Response(res.body, { status: res.status, headers });
  },
});
const db = await mf.getD1Database('DB');
for (const f of readdirSync('migrations').sort()) {
  const sql = readFileSync(`migrations/${f}`, 'utf8').replace(/--.*$/gm, '');
  for (const stmt of sql.split(/;\s*$/m).map(s => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
}
console.log(`Worker with local D1 on ${await mf.ready}`);
