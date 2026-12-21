// The HTTP-visible security checks of worker.test.mjs, run against a deployed site:
//   LIVE_URL=https://smartsnack.nikshith.cv node --test live.test.mjs
// Each run makes two throwaway accounts (sec-test-<random>@example.com) and deletes them at the end through the app's own
// delete-account route, even when a test fails. Nothing else is touched. Not checked here (only visible in the database):
// how passwords are stored (PBKDF2-SHA256, 100,000 iterations, per-user salt) and the history rows a deleted account
// leaves behind: worker.test.mjs checks both locally.
// Uses up to 18 of the 20 log-in/sign-up attempts one address gets per 15 minutes (the log-in limit test spends 11 of
// them on an email that has no account): wait 15 minutes before running it again from the same address.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { assertSessionCookie, cookieOf, entry, makeCall, signUpWith } from './test-helpers.mjs';

const BASE = (process.env.LIVE_URL ?? '').replace(/\/+$/, '');
if (!BASE) throw new Error('Set LIVE_URL, e.g. LIVE_URL=https://smartsnack.nikshith.cv');
const call = makeCall(fetch, BASE);
const signUp = signUpWith(call);
const run = randomBytes(4).toString('hex');
const email = who => `sec-test-${run}-${who}@example.com`;

const accounts = new Map(); // email -> a session cookie kept only for the clean-up
const make = async who => { const c = await signUp(email(who)); accounts.set(email(who), c); return c; };
const me = async cookie => (await (await call('/api/auth/me', { cookie })).json()).user;
const labels = async cookie => (await (await call('/api/history', { cookie })).json()).items.map(i => i.label);

after(async () => {
  for (const [address, cookie] of accounts) {
    const res = await call('/api/auth/delete-account', { method: 'POST', body: {}, cookie });
    const left = await me(cookie);
    console.log(`clean-up: ${address}: delete-account ${res.status}${res.status === 401 ? ' (already deleted)' : ''}, its session now signs in as ${JSON.stringify(left)}`);
  }
});

test('sign up sets a session cookie with HttpOnly, Secure, SameSite=Lax, Path=/ and no Domain', async () => {
  const res = await call('/api/auth/signup', { method: 'POST', body: { name: 'sec-test', email: email('a'), password: 'correct horse 1' } });
  assert.equal(res.status, 201, await res.clone().text());
  accounts.set(email('a'), cookieOf(res));
  assertSessionCookie(res.headers.get('Set-Cookie'));
  assert.equal((await me(cookieOf(res))).email, email('a'));
});

test("user A cannot read, add to or clear user B's history", async () => {
  const a = accounts.get(email('a')), b = await make('b');
  assert.equal((await call('/api/history', { method: 'POST', body: entry('A private'), cookie: a })).status, 201);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('B private'), cookie: b })).status, 201);
  assert.deepEqual(await labels(a), ['A private']);
  assert.deepEqual(await labels(b), ['B private']);
  assert.equal((await call('/api/history/clear', { method: 'POST', body: {}, cookie: b })).status, 204);
  assert.deepEqual(await labels(a), ['A private']);
  assert.deepEqual(await labels(b), []);
  // The API takes no user id, so the only way to name another user is a session, and a forged one is none.
  assert.equal((await call('/api/history', { cookie: '__Host-session=' + 'x'.repeat(43) })).status, 401);
});

test('history needs a session (401, usual error shape)', async () => {
  assert.deepEqual(await (await call('/api/auth/me')).json(), { user: null });
  const res = await call('/api/history');
  assert.equal(res.status, 401);
  assert.deepEqual(Object.keys(await res.json()).sort(), ['detail', 'status']);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x') })).status, 401);
  assert.equal((await call('/api/history/clear', { method: 'POST', body: {} })).status, 401);
});

test('POSTs from another site, or with no Origin, are refused (CSRF); so are form posts', async () => {
  const a = accounts.get(email('a'));
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x'), cookie: a, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/history', { method: 'POST', body: entry('x'), cookie: a, origin: null })).status, 403);
  assert.equal((await call('/api/history/clear', { method: 'POST', body: {}, cookie: a, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: email('a'), password: 'correct horse 1' }, origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/history', { method: 'POST', body: 'source=Ideas', type: 'application/x-www-form-urlencoded', cookie: a })).status, 415);
  assert.deepEqual(await labels(a), ['A private']); // none of the refused posts landed
});

test('input is validated (422 naming the field, 413, 400)', async () => {
  const a = accounts.get(email('a'));
  const bad = async (path, body, cookie) => {
    const res = await call(path, { method: 'POST', body, cookie });
    assert.equal(res.status, 422, path + ' ' + JSON.stringify(body).slice(0, 80));
    return (await res.json()).errors.map(e => e.field);
  };
  // Refused before the attempt counter, so these cost no sign-up attempts.
  assert.deepEqual(await bad('/api/auth/signup', { name: 'X', email: 'not-an-email', password: 'correct horse 1' }), ['email']);
  assert.deepEqual(await bad('/api/auth/signup', { name: 'X', email: email('never'), password: 'short' }), ['password']);
  assert.deepEqual(await bad('/api/auth/signup', { name: '', email: email('never'), password: 'correct horse 1' }), ['name']);
  assert.deepEqual(await bad('/api/history', { ...entry('x'), source: 'Elsewhere' }, a), ['source']);
  assert.deepEqual(await bad('/api/history', { ...entry('x'), items: [] }, a), ['items']);
  assert.equal((await call('/api/history', { method: 'POST', body: { ...entry('x'), items: [{ name: 'y'.repeat(20000) }] }, cookie: a })).status, 413);
  assert.equal((await call('/api/history', { method: 'POST', body: '{not json', cookie: a })).status, 400);
  assert.deepEqual(await labels(a), ['A private']);
});

test('SQL in input is stored as text, never run', async () => {
  const a = accounts.get(email('a'));
  const label = "x'); DROP TABLE users; --";
  assert.equal((await call('/api/history', { method: 'POST', body: entry(label), cookie: a })).status, 201);
  assert.deepEqual(await labels(a), [label, 'A private']);
  assert.equal((await me(a)).email, email('a')); // the users table is still there
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: "' OR 1=1 --@x.io", password: 'x' } })).status, 422);
  const res = await call('/api/auth/login', { method: 'POST', body: { email: "x'--@x.io", password: 'x' } });
  assert.equal(res.status, 401, await res.clone().text()); // plain text to the prepared query: no account, no error
});

test('log in: a wrong password and an unknown email get the same answer', async () => {
  const wrong = await call('/api/auth/login', { method: 'POST', body: { email: email('a'), password: 'wrong password' } });
  const unknown = await call('/api/auth/login', { method: 'POST', body: { email: email('nobody'), password: 'wrong password' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
});

test('log out ends that session (and only that one)', async () => {
  const login = await call('/api/auth/login', { method: 'POST', body: { email: email('a'), password: 'correct horse 1' } });
  assert.equal(login.status, 200, await login.clone().text());
  const second = cookieOf(login);
  assert.equal((await me(second)).email, email('a'));
  const out = await call('/api/auth/logout', { method: 'POST', body: {}, cookie: second });
  assert.equal(out.status, 204);
  assert.match(out.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal(await me(second), null);
  assert.equal((await call('/api/history', { cookie: second })).status, 401);
  assert.equal((await me(accounts.get(email('a')))).email, email('a')); // the other session is untouched
});

test("deleting the account ends its sessions and its history can't be reached; it can't log in again", async () => {
  const b = accounts.get(email('b'));
  assert.equal((await call('/api/history', { method: 'POST', body: entry('gone soon'), cookie: b })).status, 201);
  const res = await call('/api/auth/delete-account', { method: 'POST', body: {}, cookie: b });
  assert.equal(res.status, 204);
  assert.match(res.headers.get('Set-Cookie'), /Max-Age=0/);
  accounts.delete(email('b'));
  assert.equal(await me(b), null);
  assert.equal((await call('/api/history', { cookie: b })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: email('b'), password: 'correct horse 1' } })).status, 401);
});

test('log in is limited: the 11th attempt on one email within 15 minutes is refused', async () => {
  // An email with no account: 10 attempts per email per window, so 10 answers of 401 and then 429.
  const target = email('limit');
  for (let i = 1; i <= 10; i++) {
    const res = await call('/api/auth/login', { method: 'POST', body: { email: target, password: 'wrong' } });
    assert.equal(res.status, 401, `attempt ${i}: ${await res.clone().text()}`);
  }
  const blocked = await call('/api/auth/login', { method: 'POST', body: { email: target, password: 'wrong' } });
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).detail, /Too many attempts/);
});
