// What this browser keeps per person: the data of the guest or signed-in account, each under its own prefix, and which
// one is open. Accounts themselves live on the server (lib/server.ts, Cloudflare D1). The `ss.accounts` list is only
// read to move data from accounts made in this browser before that (AppContext adoptLocalAccount).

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
/** Data keys saved per account. */
export const DATA_KEYS = ['profile', 'loggedSnacks', 'snackCoins', 'challenges', 'challengesWeek', 'journalEntries', 'saved', 'history',
  'dismissed', 'viewed', 'tasteResets'] as const;
export type DataKey = typeof DATA_KEYS[number];

export const dataKey = (accountId: string, key: DataKey) => `ss.u.${accountId}.${key}`;

const read = <T,>(kv: KV, key: string, fallback: T): T => {
  try { const v = kv.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
};

export const listAccounts = (kv: KV): Account[] => read<Account[]>(kv, ACCOUNTS, []);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The first problem with a sign-up form, worded for the person, or null. The server checks again (and for an email
 * already in use). */
export const signUpProblem = (name: string, email: string, password: string): { field: 'name' | 'email' | 'password'; message: string } | null => {
  if (!name.trim()) return { field: 'name', message: 'Add a name so we know what to call you.' };
  if (!EMAIL.test(email.trim())) return { field: 'email', message: 'Enter an email address like name@example.com.' };
  if (password.length < 8) return { field: 'password', message: 'Use at least 8 characters.' };
  return null;
};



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
