// Serves the app's files, answers accounts and history itself (account.js, D1), and passes the rest of /api/* to the
// Python service on Hugging Face.
import { handleAccount } from './account.js';

const WAKING = 'Smart Snack is waking up after a quiet spell. This can take a few minutes.';
const error = (status, detail, extra) => Response.json({ detail, status, ...extra }, { status, headers: { 'Cache-Control': 'no-store' } });

/** An id for the per-visitor limits that doesn't give Hugging Face the visitor's address. */
async function visitorId(ip, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip));
  return [...new Uint8Array(mac, 0, 12)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Voice input's speech model (Whisper tiny, transformers.js), fetched through this site so the page's CSP stays 'self'.
 * Only these files: the model on Hugging Face, and ONNX Runtime's WebAssembly from jsDelivr. Kept a month in the edge
 * cache; the browser's service worker keeps its own copy for offline use. */
const ML = [
  { path: /^\/api\/ml\/hf\/(onnx-community\/whisper-tiny\.en\/resolve\/[\w.-]+\/[\w./-]+)$/, origin: 'https://huggingface.co/' },
  { path: /^\/api\/ml\/cdn\/(npm\/onnxruntime-web@[\w.-]+\/dist\/ort-wasm-[\w.-]+\.(?:mjs|wasm))$/, origin: 'https://cdn.jsdelivr.net/' },
];
async function modelFile(url, ctx) {
  const rule = ML.find(r => r.path.test(url.pathname));
  if (!rule || url.pathname.includes('..')) return error(404, 'Not found');
  const key = `${url.origin}${url.pathname}?v=2`; // v=2: answers before 2 had the wrong type for .wasm
  const kept = await caches.default.match(key);
  if (kept) return kept;
  const res = await fetch(rule.origin + url.pathname.match(rule.path)[1]);
  if (!res.ok) return error(res.status === 404 ? 404 : 502, 'The speech model could not be fetched. Try again later.');
  const ext = url.pathname.split('.').pop();
  const type = { mjs: 'text/javascript', json: 'application/json', wasm: 'application/wasm' }[ext] ?? 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': 'public, max-age=2592000', 'X-Content-Type-Options': 'nosniff' };
  if (res.headers.has('Content-Length')) headers['Content-Length'] = res.headers.get('Content-Length'); // progress, and one buffer
  const out = new Response(res.body, { headers });
  ctx.waitUntil(caches.default.put(key, out.clone()));
  return out;
}

/** The app's screens (frontend/src/App.tsx; worker.test.mjs keeps the two in step). Any other path still gets the app,
 * which shows its "page not found" screen, but with status 404 so search engines and link checkers see a real 404. */
export const APP_ROUTES = /^\/(|signup|login|setup|home|dashboard|discover|ideas|generator|scan|scanner|snack\/[^/]+|saved|history|log|stats|analytics|pantry|journal|compare|challenges|settings|more|about)\/?$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      // Only paths with no file get here. A missing file must be a 404 (the service worker would keep the app's page as that
      // file); anything else is a screen of the app.
      if (/\.[^/]*$/.test(url.pathname)) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      if (APP_ROUTES.test(url.pathname)) return env.ASSETS.fetch(new Request(new URL('/', url), request));
      const page = await env.ASSETS.fetch(new Request(new URL('/', url))); // no conditional headers: always the full page
      const headers = new Headers(page.headers);
      headers.set('Cache-Control', 'no-store, no-transform'); // no-transform: Cloudflare adds no analytics script
      return new Response(page.body, { status: 404, headers });
    }
    if (!['GET', 'HEAD', 'POST'].includes(request.method)) return error(405, 'Method Not Allowed');
    if (url.pathname.startsWith('/api/ml/')) return request.method === 'GET' ? modelFile(url, ctx) : error(405, 'Method Not Allowed');
    const visitor = await visitorId(request.headers.get('CF-Connecting-IP') ?? 'unknown', env.SNACK_PROXY_SECRET || 'local');
    const own = await handleAccount(request, env, visitor);
    if (own) return own;

    const photo = request.method === 'GET' && /^\/api\/(product-photo|photos)\//.test(url.pathname);
    const cacheKey = `${url.origin}${url.pathname}`;
    const kept = photo && await caches.default.match(cacheKey);
    if (kept) return kept;

    // Only what the API needs: no cookies, no visitor address.
    const headers = new Headers({
      'X-Snack-Secret': env.SNACK_PROXY_SECRET ?? '',
      'X-Snack-Visitor': visitor,
    });
    for (const h of ['Accept', 'Content-Type', 'Content-Length']) if (request.headers.has(h)) headers.set(h, request.headers.get(h));
    let res;
    try {
      res = await fetch(env.API + url.pathname + url.search, { method: request.method, headers, body: request.body, redirect: 'manual' });
    } catch {
      return error(503, WAKING, { waking: true });
    }
    // Every answer from the API carries this header. Without it, it's Hugging Face saying the service is starting.
    if (!res.headers.has('X-Snack-Api')) {
      ctx.waitUntil(res.body?.cancel() ?? Promise.resolve());
      return error(503, WAKING, { waking: true });
    }
    res = new Response(res.body, res);
    for (const h of [...res.headers.keys()]) if (/^(x-snack-api|server|set-cookie|link|x-proxied.*|x-request-id|vary|access-control-.*)$/i.test(h)) res.headers.delete(h);
    if (photo && res.status === 200) {
      res.headers.set('Cache-Control', 'public, max-age=604800');
      ctx.waitUntil(caches.default.put(cacheKey, res.clone()));
    } else if (!photo) {
      res.headers.set('Cache-Control', 'no-store');
    }
    return res;
  },
};
