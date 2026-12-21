// Accounts and suggestion history, answered by the Worker itself from D1 (never sent on to the Python API).
// Every query is a prepared statement with bound values. Every history query is scoped to the session's user.

const ITERATIONS = 100_000; // PBKDF2-SHA256. 100,000 is the most the Workers runtime allows.
const SESSION_DAYS = 30;
export const COOKIE = '__Host-session'; // __Host-: Secure, Path=/, no Domain, so no other subdomain can set or read it
const LIMIT = { windowSeconds: 15 * 60, perVisitor: 20, perEmail: 10 }; // log in + sign up attempts per window
const SOURCES = ['Home', 'Ideas', 'Journal', 'Scan', 'Pantry'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BODY = 20_000;
const MAX_PAYLOAD = 16_384;

const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

const json = (status, body, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const fail = (status, detail, errors) => json(status, { detail, status, ...(errors ? { errors } : {}) });

async function derive(password, salt, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

function sameBytes(a, b) {
  const x = new Uint8Array(a), y = new Uint8Array(b);
  if (x.length !== y.length) return false;
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(x, y);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const sessionCookie = (token, maxAge) =>
  `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

function cookieToken(request) {
  const m = (request.headers.get('Cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{43})(?:;|$)`));
  return m?.[1] ?? null;
}

/** The signed-in user for this request, or null. Expired sessions count as none. */
export async function currentUser(request, env) {
  const token = cookieToken(request);
  if (!token) return null;
  return env.DB.prepare(
    'SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?1 AND s.expires_at > ?2',
  ).bind(await sha256(token), Math.floor(Date.now() / 1000)).first();
}

/** A new random session for userId. The session the browser held before (if any) is ended, so a token planted before
 * log in never becomes a signed-in one (session fixation). */
async function startSession(request, env, userId) {
  const old = cookieToken(request);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = b64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); // 43 chars, base64url
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE (user_id = ?1 AND expires_at <= ?2) OR token_hash = ?3').bind(userId, now, old ? await sha256(old) : ''),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?1, ?2, ?3)')
      .bind(await sha256(token), userId, now + SESSION_DAYS * 86400),
  ]);
  return sessionCookie(token, SESSION_DAYS * 86400);
}

/** Counts one attempt against `key`; true while it is within `max` for the current window. */
async function allowAttempt(env, key, max) {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    `INSERT INTO auth_attempts (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN window_start <= ?2 - ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN window_start <= ?2 - ?3 THEN ?2 ELSE window_start END
     RETURNING count`,
  ).bind(key, now, LIMIT.windowSeconds).first();
  return row.count <= max;
}

async function readJson(request) {
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json')) return [null, fail(415, 'Send JSON.')];
  const text = await request.text();
  if (text.length > MAX_BODY) return [null, fail(413, 'That request is too large.')];
  try {
    const body = JSON.parse(text);
    if (body && typeof body === 'object' && !Array.isArray(body)) return [body, null];
  } catch { /* fall through */ }
  return [null, fail(400, 'That request is not valid JSON.')];
}

const invalid = errors => fail(422, 'Something in that request was not accepted. Check it and try again.', errors);

function credentials(body, signup) {
  const errors = [];
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!EMAIL.test(email) || email.length > 254) errors.push({ field: 'email', message: 'Enter an email address like name@example.com.' });
  if (signup && (password.length < 8 || password.length > 128)) errors.push({ field: 'password', message: 'Use 8 to 128 characters.' });
  if (!signup && (!password || password.length > 128)) errors.push({ field: 'password', message: 'Enter your password.' });
  if (signup && (!name || name.length > 60)) errors.push({ field: 'name', message: 'Add a name of up to 60 characters.' });
  return { email, password, name, errors };
}

async function signUp(request, env, visitor) {
  const [body, bad] = await readJson(request);
  if (bad) return bad;
  const { email, password, name, errors } = credentials(body, true);
  if (errors.length) return invalid(errors);
  if (!await allowAttempt(env, `v:${visitor}`, LIMIT.perVisitor)) return fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const id = crypto.randomUUID();
  const hash = b64(await derive(password, salt));
  const inserted = await env.DB.prepare(
    'INSERT INTO users (id, email, name, pw_salt, pw_hash, pw_iter) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (email) DO NOTHING RETURNING id',
  ).bind(id, email, name, b64(salt), hash, ITERATIONS).first();
  if (!inserted) return invalid([{ field: 'email', message: 'There is already an account with this email. Log in instead.' }]);
  return json(201, { user: { id, name, email } }, { 'Set-Cookie': await startSession(request, env, id) });
}

async function logIn(request, env, visitor) {
  const [body, bad] = await readJson(request);
  if (bad) return bad;
  const { email, password, errors } = credentials(body, false);
  if (errors.length) return invalid(errors);
  if (!await allowAttempt(env, `v:${visitor}`, LIMIT.perVisitor) || !await allowAttempt(env, `e:${await sha256(email)}`, LIMIT.perEmail))
    return fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  const user = await env.DB.prepare('SELECT id, name, email, pw_salt, pw_hash, pw_iter FROM users WHERE email = ?1').bind(email).first();
  // Unknown email: still spend the same work, so timing doesn't say which emails have accounts.
  const salt = user ? unb64(user.pw_salt) : new Uint8Array(16);
  const got = await derive(password, salt, user?.pw_iter ?? ITERATIONS);
  if (!user || !sameBytes(got, unb64(user.pw_hash))) return fail(401, "That email and password don't match an account.");
  return json(200, { user: { id: user.id, name: user.name, email: user.email } }, { 'Set-Cookie': await startSession(request, env, user.id) });
}

async function logOut(request, env) {
  const token = cookieToken(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(await sha256(token)).run();
  return new Response(null, { status: 204, headers: { 'Set-Cookie': sessionCookie('', 0), 'Cache-Control': 'no-store' } });
}

async function listHistory(url, env, user) {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '30', 10) || 30, 1), 100);
  const { results } = await env.DB.prepare(
    'SELECT id, created_at, source, label, payload FROM history WHERE user_id = ?1 ORDER BY id DESC LIMIT ?2',
  ).bind(user.id, limit).all();
  return json(200, { items: results.map(r => ({ id: r.id, at: r.created_at, source: r.source, label: r.label, ...JSON.parse(r.payload) })) });
}

async function addHistory(request, env, user) {
  const [body, bad] = await readJson(request);
  if (bad) return bad;
  const errors = [];
  if (!SOURCES.includes(body.source)) errors.push({ field: 'source', message: `One of ${SOURCES.join(', ')}.` });
  if (typeof body.label !== 'string' || !body.label.trim() || body.label.length > 160) errors.push({ field: 'label', message: '1 to 160 characters.' });
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 12) errors.push({ field: 'items', message: '1 to 12 snacks.' });
  if (body.rules !== undefined && !(Array.isArray(body.rules) && body.rules.every(r => typeof r === 'string'))) errors.push({ field: 'rules', message: 'A list of text.' });
  if (body.mood !== undefined && typeof body.mood !== 'string') errors.push({ field: 'mood', message: 'Text.' });
  const payload = JSON.stringify({ items: body.items, rules: body.rules ?? [], ...(body.mood ? { mood: body.mood } : {}) });
  if (payload.length > MAX_PAYLOAD) errors.push({ field: 'items', message: 'Too much to save at once.' });
  if (errors.length) return invalid(errors);
  const at = new Date().toISOString();
  const row = await env.DB.prepare('INSERT INTO history (user_id, created_at, source, label, payload) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id')
    .bind(user.id, at, body.source, body.label.trim(), payload).first();
  return json(201, { id: row.id, at });
}

/** Answers /api/auth/* and /api/history*; null for every other path (the Worker sends those to the Python API). */
export async function handleAccount(request, env, visitor) {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  const ours = url.pathname.startsWith('/api/auth/') || url.pathname === '/api/history' || url.pathname.startsWith('/api/history/');
  if (!ours) return null;
  if (!env.DB) return fail(503, 'Accounts are not set up on this server.');
  // CSRF: the session cookie is SameSite=Lax, and every POST must come from this site's own pages. In production that is
  // exactly this Worker's origin; SITE_ORIGINS is only set by dev.mjs, where a dev server's proxy sits in front.
  const allowed = env.SITE_ORIGINS ? env.SITE_ORIGINS.split(',') : [url.origin];
  if (request.method === 'POST' && !allowed.includes(request.headers.get('Origin'))) return fail(403, 'Requests must come from this site.');

  if (route === 'POST /api/auth/signup') return signUp(request, env, visitor);
  if (route === 'POST /api/auth/login') return logIn(request, env, visitor);
  if (route === 'POST /api/auth/logout') return logOut(request, env);

  const user = await currentUser(request, env);
  // "Who am I?" has an answer when logged out too (null), so a visitor's browser logs no error on every page.
  if (route === 'GET /api/auth/me') return json(200, { user: user ?? null });
  if (!user) return fail(401, 'Log in to see and keep your history.');
  if (route === 'GET /api/history') return listHistory(url, env, user);
  if (route === 'POST /api/history') return addHistory(request, env, user);
  if (route === 'POST /api/history/clear') {
    await env.DB.prepare('DELETE FROM history WHERE user_id = ?1').bind(user.id).run();
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }
  if (route === 'POST /api/auth/delete-account') {
    await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(user.id).run(); // sessions and history cascade
    return new Response(null, { status: 204, headers: { 'Set-Cookie': sessionCookie('', 0), 'Cache-Control': 'no-store' } });
  }
  return fail(404, 'Unknown API route');
}
