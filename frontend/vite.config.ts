import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const DAY = 24 * 60 * 60;
const api = process.env.API_URL || 'http://127.0.0.1:8000';
// The built app's Content Security Policy, the same one FastAPI sends (APP_CSP in backend/app/security.py; a backend
// test keeps them equal). The dev server has none: its hot reload needs inline scripts.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; "
  + "connect-src 'self'; worker-src 'self'; manifest-src 'self'; media-src 'self' blob:; object-src 'none'; "
  + "base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const SECURITY_HEADERS = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };

// No API key and no env injection: the browser only talks to the local backend.
export default defineConfig({
  plugins: [
    react(),
    // Offline support. The app shell, fonts and icons are precached. Snack pages and photos you opened are kept in
    // small runtime caches; the last Home picks are kept too. Search and new suggestions still need the server.
    VitePWA({
      registerType: 'prompt', // the app asks before switching to a new version (UpdatePrompt)
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'theme.js'],
      manifest: {
        name: 'Smart Snack',
        short_name: 'Smart Snack',
        description: 'Snack ideas, health grades and barcode scanning that run on your own computer.',
        start_url: '/home',
        scope: '/',
        display: 'standalone',
        background_color: '#f4f0e7',
        theme_color: '#1f4d3a',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: '/maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}'],
        navigateFallback: '/index.html',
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
            // Home picks: offline, the last answer whatever was asked (the app marks it "Saved earlier").
            urlPattern: ({ url }) => url.pathname === '/api/picks',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'home-picks', networkTimeoutSeconds: 6,
              matchOptions: { ignoreSearch: true },
              expiration: { maxEntries: 3, maxAgeSeconds: 7 * DAY },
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
