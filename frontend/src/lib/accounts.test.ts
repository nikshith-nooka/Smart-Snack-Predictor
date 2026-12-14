import { describe, expect, it } from 'vitest';
import { createAccount, dataKey, deleteAccountData, exportData, getSession, GUEST, listAccounts, logIn, migrateLegacy, signUpProblem, type KV } from './accounts';

const memory = (): KV => {
  const m = new Map<string, string>();
  return {
    getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: k => void m.delete(k),
    key: i => [...m.keys()][i] ?? null, get length() { return m.size; },
  };
};

describe('local accounts', () => {
  it('stores a salted hash, never the password, and logs in only with the right one', async () => {
    const kv = memory();
    const a = await createAccount(kv, 'Sam', 'Sam@Example.com', 'correct horse');
    const stored = JSON.stringify(listAccounts(kv));
    expect(stored).not.toContain('correct horse');
    expect(a.email).toBe('sam@example.com');
    expect((await logIn(kv, 'sam@example.com ', 'correct horse'))?.id).toBe(a.id);
    expect(await logIn(kv, 'sam@example.com', 'wrong horse')).toBeNull();
    expect(await logIn(kv, 'nobody@example.com', 'correct horse')).toBeNull();
    const b = await createAccount(kv, 'Kim', 'kim@example.com', 'correct horse');
    expect(b.hash).not.toBe(a.hash); // different salt
  });

  it('explains what is wrong with a sign-up form', async () => {
    const kv = memory();
    await createAccount(kv, 'Sam', 'sam@example.com', '12345678');
    expect(signUpProblem(kv, '', 'x@y.z', '12345678')?.field).toBe('name');
    expect(signUpProblem(kv, 'A', 'not-an-email', '12345678')?.field).toBe('email');
    expect(signUpProblem(kv, 'A', 'SAM@example.com', '12345678')?.message).toMatch(/already/);
    expect(signUpProblem(kv, 'A', 'a@b.co', 'short')?.field).toBe('password');
    expect(signUpProblem(kv, 'A', 'a@b.co', 'long enough')).toBeNull();
  });

  it('exports and deletes one account without touching another', async () => {
    const kv = memory();
    const a = await createAccount(kv, 'Sam', 'sam@example.com', '12345678');
    const b = await createAccount(kv, 'Kim', 'kim@example.com', '12345678');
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
