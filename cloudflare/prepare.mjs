// Turns frontend/dist into a Cloudflare Workers site in .cloudflare/ (gitignored). See README.md in this folder.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const NAME = 'smartsnack';
const DOMAIN = 'nikshith.cv';
// The Hugging Face Space that answers /api/* (deploy/huggingface).
const API = 'https://nikki-nooka-smart-snack-api.hf.space';
// The D1 database for accounts and history: `npx wrangler@4 d1 create smartsnack` prints this id (not a secret).
// Empty: the site still works, and /api/auth/* and /api/history answer 503.
const D1_ID = 'd8620d17-08f1-4ff1-81e3-8d9510fb65b3';

const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'frontend', 'dist');
const out = join(root, '.cloudflare');
const site = join(out, 'public');

if (!existsSync(join(dist, 'index.html'))) throw new Error('No frontend/dist/index.html: build the app first.');
const html = readFileSync(join(dist, 'index.html'), 'utf8');
if (!/["']\/assets\//.test(html)) throw new Error('frontend/dist was built for a sub-path. Build again without BASE_PATH.');
// The same policy the API and vite preview send; the build carries it without frame-ancestors.
const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1].replaceAll('&#39;', "'");
if (!csp) throw new Error('No Content Security Policy in frontend/dist/index.html.');

rmSync(out, { recursive: true, force: true });
cpSync(dist, site, { recursive: true });

// no-transform on pages: stops Cloudflare adding its analytics script to them.
writeFileSync(join(site, '_headers'), `/*
  Cache-Control: public, max-age=0, must-revalidate, no-transform
  X-Content-Type-Options: nosniff
  Strict-Transport-Security: max-age=31536000
  Referrer-Policy: no-referrer
  X-Frame-Options: DENY
  Permissions-Policy: camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()
  Content-Security-Policy: ${csp}; frame-ancestors 'none'

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`);
for (const f of ['worker.js', 'account.js']) cpSync(join(import.meta.dirname, f), join(out, f));
writeFileSync(join(out, 'wrangler.json'), JSON.stringify({
  name: `nikshith-${NAME}`,
  main: 'worker.js',
  compatibility_date: '2026-12-01',
  workers_dev: true,
  preview_urls: false,
  send_metrics: false,
  vars: { API },
  ...(D1_ID ? { d1_databases: [{ binding: 'DB', database_name: NAME, database_id: D1_ID, migrations_dir: '../cloudflare/migrations' }] } : {}),
  routes: [{ pattern: `${NAME}.${DOMAIN}/*`, zone_name: DOMAIN }],
  assets: { directory: './public', binding: 'ASSETS', not_found_handling: 'none', run_worker_first: ['/api/*'] },
}, null, 2));
console.log(`.cloudflare/ is ready for ${NAME}.${DOMAIN}, with ${API} answering /api/*.`);
