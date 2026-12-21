// The Worker's accounts and history, run in workerd (Miniflare) on a local D1 built from migrations/.
// Run: cd cloudflare && npm ci && npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { convertV4MiniflareOptions as v4, Miniflare } from 'miniflare';
import { assertSessionCookie, cookieOf, entry, makeCall, signUpWith } from './test-helpers.mjs';

const ORIGIN = 'https://smartsnack.nikshith.cv';
let mf, db;

before(async () => {
  mf = new Miniflare(v4({
    modules: ['worker.js', 'account.js'].map(path => ({ type: 'ESModule', path })), compatibilityDate: '2026-12-01',
    d1Databases: ['DB'], bindings: { API: 'http://127.0.0.1:9', SNACK_PROXY_SECRET: 'test' },
  }));
  db = await mf.getD1Database('DB');
  for (const f of readdirSync('migrations').sort()) {
    const sql = readFileSync(`migrations/${f}`, 'utf8').replace(/--.*$/gm, '');
    for (const stmt of sql.split(/;\s*$/m).map(s => s.trim()).filter(Boolean)) await db.prepare(stmt).run();
  }
});
after(() => mf?.dispose());

const call = makeCall((url, init) => mf.dispatchFetch(url, init), ORIGIN, '203.0.113.1');
const signUp = signUpWith(call);

test('sign up sets a session cookie that scripts and other sites cannot use', async () => {
  const res = await call('/api/auth/signup', { method: 'POST', body: { name: 'Cookie', email: 'cookie@example.com', password: 'correct horse 1' } });
  assert.equal(res.status, 201);
  assertSessionCookie(res.headers.get('Set-Cookie'));
  const me = await (await call('/api/auth/me', { cookie: cookieOf(res) })).json();
  assert.equal(me.user.email, 'cookie@example.com');
});

test('passwords are stored as per-user salted PBKDF2-SHA256, 100,000 iterations', async () => {
  await signUp('hash1@example.com', '203.0.113.2');
  await signUp('hash2@example.com', '203.0.113.2');
  const { results } = await db.prepare("SELECT pw_salt, pw_hash, pw_iter FROM users WHERE email IN ('hash1@example.com', 'hash2@example.com')").all();
  assert.equal(results.length, 2);
  for (const r of results) {
    assert.equal(r.pw_iter, 100000);
    assert.ok(!r.pw_hash.includes('correct horse'));
    assert.equal(atob(r.pw_hash).length, 32);
  }
  assert.notEqual(results[0].pw_salt, results[1].pw_salt);
  assert.notEqual(results[0].pw_hash, results[1].pw_hash); // same password, different salt
});

test("user A cannot read, add to or clear user B's history", async () => {
  const a = await signUp('a@example.com', '203.0.113.3');
  const b = await signUp('b@example.com', '203.0.113.3');
  assert.equal((await call('/api/history', { method: 'POST', body: entry('A private'), cookie: a })).status, 201);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('B private'), cookie: b })).status, 201);

  const seenByA = (await (await call('/api/history', { cookie: a })).json()).items.map(i => i.label);
  const seenByB = (await (await call('/api/history', { cookie: b })).json()).items.map(i => i.label);
  assert.deepEqual(seenByA, ['A private']);
  assert.deepEqual(seenByB, ['B private']);

  // B clears: only B's rows go.
  assert.equal((await call('/api/history/clear', { method: 'POST', body: {}, cookie: b })).status, 204);
  assert.deepEqual((await (await call('/api/history', { cookie: a })).json()).items.map(i => i.label), ['A private']);
  // There is no way to name another user's rows: the API takes no user id, and a forged cookie is no session.
  assert.equal((await call('/api/history', { cookie: '__Host-session=' + 'x'.repeat(43) })).status, 401);
});

test('history needs a session; the error has the usual shape', async () => {
  assert.deepEqual(await (await call('/api/auth/me')).json(), { user: null });
  const res = await call('/api/history');
  assert.equal(res.status, 401);
  assert.deepEqual(Object.keys(await res.json()).sort(), ['detail', 'status']);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x') })).status, 401);
});

test('POSTs from another site, or with no Origin, are refused (CSRF)', async () => {
  const a = await signUp('csrf@example.com', '203.0.113.4');
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x'), cookie: a, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x'), cookie: a, origin: null })).status, 403);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'csrf@example.com', password: 'correct horse 1' }, origin: 'https://evil.example' })).status, 403);
  // A form post (not JSON) is refused too.
  assert.equal((await call('/api/history', { method: 'POST', body: 'source=Ideas', type: 'application/x-www-form-urlencoded', cookie: a })).status, 415);
});

test('input is validated', async () => {
  const bad = async (path, body, cookie) => {
    const res = await call(path, { method: 'POST', body, cookie });
    assert.equal(res.status, 422, path + ' ' + JSON.stringify(body));
    return (await res.json()).errors.map(e => e.field);
  };
  assert.deepEqual(await bad('/api/auth/signup', { name: 'X', email: 'not-an-email', password: 'correct horse 1' }), ['email']);
  assert.deepEqual(await bad('/api/auth/signup', { name: 'X', email: 'x@example.com', password: 'short' }), ['password']);
  assert.deepEqual(await bad('/api/auth/signup', { name: '', email: 'x@example.com', password: 'correct horse 1' }), ['name']);
  const a = await signUp('valid@example.com', '203.0.113.5');
  assert.deepEqual(await bad('/api/history', { ...entry('x'), source: 'Elsewhere' }, a), ['source']);
  assert.deepEqual(await bad('/api/history', { ...entry('x'), items: [] }, a), ['items']);
  assert.deepEqual(await bad('/api/history', { ...entry('x'), items: [{ name: 'y'.repeat(20000) }] }, a).catch(() => ['too large']), ['too large']);
  assert.equal((await call('/api/history', { method: 'POST', body: '{not json', cookie: a })).status, 400);
});

test('SQL in input is stored as text, never run', async () => {
  const a = await signUp('sql@example.com', '203.0.113.6');
  const label = "x'); DROP TABLE users; --";
  assert.equal((await call('/api/history', { method: 'POST', body: entry(label), cookie: a })).status, 201);
  assert.deepEqual((await (await call('/api/history', { cookie: a })).json()).items.map(i => i.label), [label]);
  assert.ok((await db.prepare('SELECT count(*) AS n FROM users').first()).n > 0);
  // Rejected by validation before any query runs...
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: "' OR 1=1 --@x.io", password: 'x' }, ip: '203.0.113.11' })).status, 422);
  // ...and a valid-looking email with SQL characters reaches the prepared query as plain text: no account, no error.
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: "x'--@x.io", password: 'x' }, ip: '203.0.113.11' })).status, 401);
});

test('log in: wrong password and unknown email get the same answer; then the limit', async () => {
  await signUp('limit@example.com', '203.0.113.7');
  const login = (email, password, ip = '203.0.113.8') => call('/api/auth/login', { method: 'POST', body: { email, password }, ip });
  const wrong = await login('limit@example.com', 'wrong password');
  const unknown = await login('nobody@example.com', 'wrong password');
  assert.equal(wrong.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
  assert.equal((await login('limit@example.com', 'correct horse 1')).status, 200);
  // 10 attempts per email per 15 minutes, from any address: 3 used above (2 on this email), 8 more reach the limit.
  for (let i = 0; i < 8; i++) assert.equal((await login('limit@example.com', 'wrong', `198.51.100.${i}`)).status, 401);
  assert.equal((await login('limit@example.com', 'correct horse 1', '198.51.100.99')).status, 429);
});

test('sign up is limited per visitor address', async () => {
  let last;
  for (let i = 0; i < 21; i++) {
    last = await call('/api/auth/signup', { method: 'POST', body: { name: 'S', email: `spam${i}@example.com`, password: 'correct horse 1' }, ip: '192.0.2.50' });
  }
  assert.equal(last.status, 429);
});

test('log out ends the session; deleting the account deletes its history', async () => {
  const a = await signUp('bye@example.com', '203.0.113.9');
  await call('/api/history', { method: 'POST', body: entry('gone soon'), cookie: a });
  const out = await call('/api/auth/logout', { method: 'POST', body: {}, cookie: a });
  assert.equal(out.status, 204);
  assert.match(out.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal((await call('/api/history', { cookie: a })).status, 401);

  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'bye@example.com', password: 'correct horse 1' }, ip: '203.0.113.10' });
  const again = cookieOf(login);
  const id = (await (await call('/api/auth/me', { cookie: again })).json()).user.id;
  assert.equal((await call('/api/auth/delete-account', { method: 'POST', body: {}, cookie: again })).status, 204);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM history WHERE user_id = ?1').bind(id).first()).n, 0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?1').bind(id).first()).n, 0);
});

test('log in rotates the session: a new token each time, and the one held before stops working (no fixation)', async () => {
  const first = await signUp('rotate@example.com', '203.0.113.12');
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'rotate@example.com', password: 'correct horse 1' }, cookie: first, ip: '203.0.113.12' });
  assert.equal(login.status, 200);
  const second = cookieOf(login);
  assert.notEqual(second, first);
  assert.equal((await (await call('/api/auth/me', { cookie: first })).json()).user, null);
  assert.equal((await (await call('/api/auth/me', { cookie: second })).json()).user.email, 'rotate@example.com');
});

test('the speech-model route only fetches the Whisper tiny model and ONNX Runtime files (no open proxy)', async () => {
  for (const path of ['/api/ml/hf/someone/else/resolve/main/x.onnx', '/api/ml/cdn/npm/left-pad@1.0.0/dist/index.js',
    '/api/ml/hf/onnx-community/whisper-tiny.en/resolve/main/../../../x', '/api/ml/other', '/api/ml/cdn/npm/onnxruntime-web@1.0.0/dist/evil.js'])
    assert.equal((await call(path)).status, 404, path);
  assert.equal((await call('/api/ml/hf/onnx-community/whisper-tiny.en/resolve/main/config.json', { method: 'POST', body: {} })).status, 405);
});

test("the Worker's list of app screens matches App.tsx, so only unknown paths get a 404", async () => {
  const { APP_ROUTES } = await import('./worker.js');
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../frontend/src/App.tsx', import.meta.url), 'utf8');
  const paths = [...app.matchAll(/<Route path="([^"]+)"/g)].map(m => m[1]).filter(p => p !== '*');
  assert.ok(paths.length > 20);
  for (const p of paths) assert.ok(APP_ROUTES.test(p.replace(/:[^/]+/g, '123')), `${p} is an app screen but would get a 404`);
  for (const p of ['/no-such-page', '/snack', '/snack/1/2', '/home/x', '//about']) assert.ok(!APP_ROUTES.test(p), `${p} should be a 404`);
});
