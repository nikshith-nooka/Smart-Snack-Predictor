import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const DAY = 24 * 60 * 60;
const api = process.env.API_URL || 'http://127.0.0.1:8000';
// The built app's Content Security Policy, the same one FastAPI sends (APP_CSP in backend/app/security.py; a backend
// test keeps them equal). The dev server has none: its hot reload needs inline scripts.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; "
  + "connect-src 'self'; worker-src 'self'; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; "
  + "base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
// Build-time settings for hosting the app away from the API (docs/deploy.md), both optional:
// BASE_PATH, the sub-path the app is served from (GitHub Pages: /Smart-Snack-Predictor/), default /;
// VITE_API_URL, the API's origin when it is not the app's own (https://<space>.hf.space), default the same origin.
const base = `/${(process.env.BASE_PATH || '/').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
const apiOrigin = process.env.VITE_API_URL ? new URL(process.env.VITE_API_URL).origin : '';
// With a separate API origin, the app may fetch from it and show its photos; nothing else changes.
const PAGE_CSP = apiOrigin ? CSP.replace("connect-src 'self'", `connect-src 'self' ${apiOrigin}`).replace("img-src 'self'", `img-src 'self' ${apiOrigin}`) : CSP;
const SECURITY_HEADERS = { 'Content-Security-Policy': PAGE_CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };

// Static hosts such as GitHub Pages send no headers, so the build also carries the policy in a <meta> tag
// (without frame-ancestors, which browsers ignore there and warn about).
const cspMeta: Plugin = {
  name: 'csp-meta',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: PAGE_CSP.replace(/; frame-ancestors 'none'$/, '') }, injectTo: 'head-prepend' }],
};

// ONNX Runtime's WebAssembly (27 MB, over Cloudflare's 25 MB file limit) is fetched at run time through /api/ml/
// (lib/voice.ts), so the copy the bundler finds is left out of the build.
const dropOrtWasm: Plugin = {
  name: 'drop-ort-wasm',
  apply: 'build',
  generateBundle: (_, bundle) => { for (const f of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(f)) delete bundle[f]; },
};

// No API key: the browser only talks to the snack API.
export default defineConfig({
  base,
  plugins: [
    react(),
    cspMeta,
    dropOrtWasm,
    // Offline support. The app shell, fonts and icons are precached. Snack pages and photos you opened are kept in
    // small runtime caches; the last Home picks are kept too. Search and new suggestions still need the server.
    VitePWA({
      registerType: 'prompt', // the app asks before switching to a new version (UpdatePrompt)
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'theme.js'],
      manifest: {
        name: 'Smart Snack',
        short_name: 'Smart Snack',
        description: 'Snack ideas, health grades and barcode scanning, with the facts behind every grade.',
        start_url: `${base}home`,
        scope: base,
        display: 'standalone',
        background_color: '#f7f7f5',
        theme_color: '#2e7d32',
        icons: [
          { src: `${base}pwa-192x192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}pwa-512x512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${base}maskable-512x512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // Snack pages (by barcode, or by name / recipe id): the network first, the saved copy when offline.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/snacks/') || url.pathname === '/api/lookup',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'snack-details', networkTimeoutSeconds: 6,
              expiration: { maxEntries: 60, maxAgeSeconds: 30 * DAY },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Product and recipe photos rarely change: the saved copy first.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/product-photo/') || url.pathname.startsWith('/api/photos/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'snack-photos',
              expiration: { maxEntries: 120, maxAgeSeconds: 30 * DAY },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Voice input's speech model and ONNX Runtime (lib/voice.ts): downloaded once, then used offline.
            urlPattern: ({ url }) => url.pathname.startsWith('/api/ml/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'voice-model',
              expiration: { maxEntries: 20, maxAgeSeconds: 180 * DAY },
              cacheableResponse: { statuses: [200] },
            },
          },
          {
            // Home picks: offline, the last answer whatever was asked (the app marks it "Saved earlier").
            urlPattern: ({ url }) => url.pathname === '/api/picks',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'home-picks', networkTimeoutSeconds: 6,
              matchOptions: { ignoreSearch: true },
              expiration: { maxEntries: 1, maxAgeSeconds: 7 * DAY }, // one: ignoreSearch would answer with the oldest
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: Number(process.env.PORT) || 5173,
    // API_URL lets the dev server talk to a backend on another port (API_URL=http://127.0.0.1:8101 npm run dev).
    proxy: { '/api': api },
  },
  // `vite preview` serves the production build (and its service worker) with the same /api proxy.
  preview: { port: Number(process.env.PORT) || 4173, proxy: { '/api': api }, headers: SECURITY_HEADERS },
});
