// Shared by worker.test.mjs (Miniflare, local D1) and live.test.mjs (a deployed site over HTTPS).
import assert from 'node:assert/strict';

/** call(path, options): a request to `base` through `fetchFn`, as the app's own pages send it (Origin = the site). */
export const makeCall = (fetchFn, base, defaultIp) => (path, { method = 'GET', body, cookie, origin = new URL(base).origin, ip = defaultIp, type = 'application/json' } = {}) =>
  fetchFn(`${base}${path}`, {
    method, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    headers: { ...(type && body !== undefined ? { 'Content-Type': type } : {}), ...(origin ? { Origin: origin } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
  });

export const cookieOf = res => res.headers.get('Set-Cookie').split(';')[0];

export const signUpWith = call => async (email, ip) => {
  const res = await call('/api/auth/signup', { method: 'POST', body: { name: email.split('@')[0], email, password: 'correct horse 1' }, ip });
  assert.equal(res.status, 201, await res.clone().text());
  return cookieOf(res);
};

export const entry = label => ({ source: 'Ideas', label, items: [{ name: 'Apple', grade: 'A' }], rules: ['Vegan'] });

/** The flags that keep the session cookie from scripts, plain HTTP, other sites and other subdomains. */
export function assertSessionCookie(c) {
  assert.match(c, /^__Host-session=[A-Za-z0-9_-]{43};/);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(c.includes(flag), flag);
  assert.ok(!/Domain=/i.test(c));
}
