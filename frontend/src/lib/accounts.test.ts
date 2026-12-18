import { describe, expect, it } from 'vitest';
import { dataKey, deleteAccountData, exportData, getSession, GUEST, listAccounts, migrateLegacy, signUpProblem, type Account, type KV } from './accounts';

const memory = (): KV => {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: k => void m.delete(k),
    key: i => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
};

/** An account made in this browser before accounts moved to the server. */
const legacyAccount = (kv: KV, name: string, email: string): Account => {
  const a: Account = { id: crypto.randomUUID(), name, email, salt: 'c2FsdA==', hash: 'LEGACY-PBKDF2-HASH', createdAt: '2026-01-01T00:00:00.000Z' };
  kv.setItem('ss.accounts', JSON.stringify([...listAccounts(kv), a]));
  return a;
};

describe('local accounts', () => {
  it('explains what is wrong with a sign-up form', () => {
    expect(signUpProblem('', 'x@y.z', '12345678')?.field).toBe('name');
    expect(signUpProblem('A', 'not-an-email', '12345678')?.field).toBe('email');
    expect(signUpProblem('A', 'a@b.co', 'short')?.field).toBe('password');
    expect(signUpProblem('A', 'a@b.co', 'long enough')).toBeNull();
  });

  it('exports and deletes one account without touching another', () => {
    const kv = memory();
    const a = legacyAccount(kv, 'Sam', 'sam@example.com');
    const b = legacyAccount(kv, 'Kim', 'kim@example.com');
    kv.setItem(dataKey(a.id, 'saved'), JSON.stringify([{ snack: { name: 'Apple' } }]));
    kv.setItem(dataKey(b.id, 'saved'), JSON.stringify([]));
    const out = exportData(kv, a.id);
    expect(out.account).toEqual({ name: 'Sam', email: 'sam@example.com', createdAt: a.createdAt });
    expect(JSON.stringify(out)).not.toContain(a.hash);
    expect(out.saved).toEqual([{ snack: { name: 'Apple' } }]);
    kv.setItem(dataKey(a.id, 'dismissed'), JSON.stringify([{ snack: { name: 'Pear sauce', code: '1' }, at: 'x' }]));
    expect(exportData(kv, a.id)).toMatchObject({ dismissed: [{ snack: { name: 'Pear sauce' } }], viewed: null, tasteResets: null });  // taste is part of "Download my data"
    deleteAccountData(kv, a.id);
    expect(listAccounts(kv).map(x => x.id)).toEqual([b.id]);
    expect(kv.getItem(dataKey(a.id, 'saved'))).toBeNull();
    expect(kv.getItem(dataKey(a.id, 'dismissed'))).toBeNull();
    expect(kv.getItem(dataKey(b.id, 'saved'))).toBe('[]');
  });

  it('moves data saved before accounts existed into the guest space', () => {
    const kv = memory();
    kv.setItem('profile', '{"name":"Old"}');
    kv.setItem('loggedSnacks', '[1]');
    kv.setItem('theme', '"dark"');
    expect(migrateLegacy(kv)).toBe(true);
    expect(kv.getItem(dataKey(GUEST, 'profile'))).toBe('{"name":"Old"}');
    expect(kv.getItem(dataKey(GUEST, 'loggedSnacks'))).toBe('[1]');
    expect(kv.getItem('profile')).toBeNull();
    expect(kv.getItem('ss.theme')).toBe('dark');
    expect(getSession(kv)).toBe(GUEST);
    expect(migrateLegacy(kv)).toBe(false);
  });
});
