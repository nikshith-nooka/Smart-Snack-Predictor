// Local accounts: kept in this browser only (server accounts are a later milestone). Passwords are never
// stored: PBKDF2-SHA-256 with a random salt, compared on log in. Each account's data lives under its own prefix.

export interface Account {
  id: string;
  name: string;
  email: string;
  salt: string;   // base64
  hash: string;   // base64 PBKDF2 output
  createdAt: string;
}

export type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export const GUEST = 'guest';
const ACCOUNTS = 'ss.accounts';
const SESSION = 'ss.session';
const ITERATIONS = 150_000;
/** Data keys saved per account. */
export const DATA_KEYS = ['profile', 'loggedSnacks', 'snackCoins', 'challenges', 'challengesWeek', 'journalEntries', 'saved', 'history',
  'dismissed', 'viewed', 'tasteResets'] as const;
export type DataKey = typeof DATA_KEYS[number];

export const dataKey = (accountId: string, key: DataKey) => `ss.u.${accountId}.${key}`;

const b64 = (bytes: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: ITERATIONS }, key, 256);
  return b64(bits);
}

const read = <T,>(kv: KV, key: string, fallback: T): T => {
  try { const v = kv.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
};

export const listAccounts = (kv: KV): Account[] => read<Account[]>(kv, ACCOUNTS, []);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first problem with a sign-up form, worded for the person, or null. */
export const signUpProblem = (kv: KV, name: string, email: string, password: string): { field: 'name' | 'email' | 'password'; message: string } | null => {
  if (!name.trim()) return { field: 'name', message: 'Add a name so we know what to call you.' };
  if (!EMAIL.test(email.trim())) return { field: 'email', message: 'Enter an email address like name@example.com.' };
  if (listAccounts(kv).some(a => a.email === email.trim().toLowerCase())) return { field: 'email', message: 'There is already an account with this email on this device. Log in instead.' };
  if (password.length < 8) return { field: 'password', message: 'Use at least 8 characters.' };
  return null;
};

export async function createAccount(kv: KV, name: string, email: string, password: string): Promise<Account> {
  const problem = signUpProblem(kv, name, email, password);
  if (problem) throw new Error(problem.message);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const account: Account = {
    id: crypto.randomUUID(), name: name.trim(), email: email.trim().toLowerCase(),
    salt: b64(salt), hash: await derive(password, salt), createdAt: new Date().toISOString(),
  };
  kv.setItem(ACCOUNTS, JSON.stringify([...listAccounts(kv), account]));
  return account;
}

/** The account when the email and password match, otherwise null (same answer for either mistake). */
export async function logIn(kv: KV, email: string, password: string): Promise<Account | null> {
  const account = listAccounts(kv).find(a => a.email === email.trim().toLowerCase());
  if (!account) return null;
  return (await derive(password, unb64(account.salt))) === account.hash ? account : null;
}

export const getSession = (kv: KV): string | null => kv.getItem(SESSION);
export const setSession = (kv: KV, id: string | null) => (id ? kv.setItem(SESSION, id) : kv.removeItem(SESSION));

/** Every saved value for one account, for "Download my data". The password hash is left out. */
export const exportData = (kv: KV, id: string): Record<string, unknown> & { account: { name: string; email?: string; createdAt?: string } } => {
  const account = listAccounts(kv).find(a => a.id === id);
  const data: Record<string, unknown> = Object.fromEntries(DATA_KEYS.map(k => [k, read(kv, dataKey(id, k), null)]));
  return { account: account ? { name: account.name, email: account.email, createdAt: account.createdAt } : { name: 'Guest' }, ...data };
};

/** Removes the account (if any) and everything saved under it. */
export const deleteAccountData = (kv: KV, id: string) => {
  DATA_KEYS.forEach(k => kv.removeItem(dataKey(id, k)));
  kv.setItem(ACCOUNTS, JSON.stringify(listAccounts(kv).filter(a => a.id !== id)));
  if (getSession(kv) === id) setSession(kv, null);
};

/** Data saved before accounts existed (plain "profile", "loggedSnacks", ... keys) moves to the guest space once. */
export const migrateLegacy = (kv: KV) => {
  if (kv.getItem('profile') === null) return false;
  for (const k of DATA_KEYS) {
    const v = kv.getItem(k);
    if (v !== null && kv.getItem(dataKey(GUEST, k)) === null) kv.setItem(dataKey(GUEST, k), v);
    kv.removeItem(k);
  }
  const theme = kv.getItem('theme');
  if (theme) { kv.setItem('ss.theme', theme.replace(/"/g, '')); kv.removeItem('theme'); }
  if (!getSession(kv)) setSession(kv, GUEST);
  return true;
};
