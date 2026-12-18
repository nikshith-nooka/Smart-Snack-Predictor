// Accounts and saved history, answered by the site's Worker from Cloudflare D1 (cloudflare/account.js).
// The session is an HttpOnly cookie the browser sends by itself: nothing secret is kept in JavaScript or localStorage.
import type { HistoryEntry } from '../types';

export type ServerUser = { id: string; name: string; email: string };

/** A refusal from the server, with the form field it is about when there is one. */
export class AccountError extends Error {
  constructor(message: string, readonly status: number, readonly field?: string) { super(message); }
}

const OFFLINE = "Can't reach Smart Snack. Check your connection and try again.";

async function call(path: string, body?: unknown): Promise<Response> {
  try {
    return await fetch(path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AccountError(OFFLINE, 0);
  }
}

async function refusal(res: Response): Promise<AccountError> {
  // The Python API alone (Docker, or `npm run dev` without cloudflare/dev.mjs) has no account routes.
  if (res.status === 404) return new AccountError("Accounts aren't available on this copy of Smart Snack. You can continue without an account.", 404);
  const d = await res.json().catch(() => ({})) as { detail?: string; errors?: { field: string; message: string }[] };
  const first = d.errors?.[0];
  return new AccountError(first?.message ?? d.detail ?? OFFLINE, res.status, first?.field);
}

/** The signed-in user, null when not signed in, 'offline' when the server can't be reached. */
export async function currentUser(): Promise<ServerUser | null | 'offline'> {
  try {
    const res = await call('/api/auth/me');
    return res.ok ? (await res.json()).user ?? null : 'offline';
  } catch {
    return 'offline';
  }
}

export async function signUp(name: string, email: string, password: string): Promise<ServerUser> {
  const res = await call('/api/auth/signup', { name, email, password });
  if (!res.ok) throw await refusal(res);
  return (await res.json()).user;
}

/** null when the email and password don't match; throws for anything else (too many tries, offline...). */
export async function logIn(email: string, password: string): Promise<ServerUser | null> {
  const res = await call('/api/auth/login', { email, password });
  if (res.status === 401) return null;
  if (!res.ok) throw await refusal(res);
  return (await res.json()).user;
}

export async function logOut(): Promise<void> {
  await call('/api/auth/logout', {}).catch(() => undefined); // the cookie expires anyway; never block leaving
}

export async function deleteAccount(): Promise<void> {
  const res = await call('/api/auth/delete-account', {});
  if (!res.ok) throw await refusal(res);
}

export async function saveHistory(e: Pick<HistoryEntry, 'source' | 'label' | 'items' | 'rules' | 'mood'>): Promise<void> {
  const res = await call('/api/history', { source: e.source, label: e.label.slice(0, 160), items: e.items.slice(0, 12), rules: e.rules ?? [], ...(e.mood ? { mood: e.mood } : {}) });
  if (!res.ok) throw await refusal(res);
}

export async function loadHistory(): Promise<HistoryEntry[]> {
  const res = await call('/api/history?limit=50');
  if (!res.ok) throw await refusal(res);
  const { items } = await res.json() as { items: (Omit<HistoryEntry, 'id'> & { id: number })[] };
  return items.map(i => ({ ...i, id: String(i.id) }));
}

export async function clearHistory(): Promise<void> {
  const res = await call('/api/history/clear', {});
  if (!res.ok) throw await refusal(res);
}
