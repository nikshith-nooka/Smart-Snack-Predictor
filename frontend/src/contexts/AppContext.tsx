import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Challenge, GeneratedSnack, HistoryEntry, JournalEntry, LoggedSnack, SavedSnack, SnackDetails, TasteEvent, TasteResets, TasteSignals, UserProfile } from '../types';
import { createAccount, dataKey, deleteAccountData, exportData, getSession, GUEST, listAccounts, logIn, migrateLegacy, setSession, type DataKey } from '../lib/accounts';
import { addHistory, addTasteEvent, applySnackToChallenges, emptyProfile, healthyStreakDays, normaliseProfile, snackKey, tasteId, tasteSignals, toggleSaved, weekId, weeklyChallenges } from '../lib/rules';
import { forgetOfflineCopies, markSynced } from '../lib/offline';

// ---------- theme (per device) ----------
export type ThemeChoice = 'system' | 'light' | 'dark';
type ThemeContextType = { choice: ThemeChoice; setChoice: (c: ThemeChoice) => void; dark: boolean };
const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const useTheme = () => {
  const c = useContext(ThemeContext);
  if (!c) throw new Error('useTheme must be used inside AppProvider');
  return c;
};

// ---------- account and user data ----------
export type Session = { id: string; name: string; email?: string };

type UserContextType = {
  session: Session | null;
  profile: UserProfile | null;
  loggedSnacks: LoggedSnack[];
  snackCoins: number;
  streak: number;
  challenges: Challenge[];
  journalEntries: JournalEntry[];
  saved: SavedSnack[];
  history: HistoryEntry[];
  signUp: (name: string, email: string, password: string) => Promise<void>;
  logInWith: (email: string, password: string) => Promise<boolean>;
  continueAsGuest: () => void;
  logOut: () => void;
  deleteMyData: () => void;
  downloadMyData: () => void;
  setProfile: (profile: UserProfile) => void;
  updateProfile: (patch: Partial<UserProfile>) => void;
  logSnack: (snack: SnackDetails, mood: LoggedSnack['mood'], satisfaction: number) => void;
  removeLog: (id: string) => void;
  /** Clears the "logged offline" mark once the entries' swap ideas have loaded. */
  markLogsSynced: (ids: string[]) => void;
  updatePantry: (items: string[]) => void;
  addJournalEntry: (entry: JournalEntry) => void;
  fetchChallenges: () => void;
  toggleSave: (snack: GeneratedSnack) => boolean;
  isSaved: (snack: GeneratedSnack) => boolean;
  recordHistory: (entry: Omit<HistoryEntry, 'id' | 'at'>) => void;
  clearHistory: () => void;
  /** Taste: "not for me" snacks, recently opened snacks, and when saved/logged snacks stopped counting. */
  dismissed: TasteEvent[];
  viewed: TasteEvent[];
  tasteResets: TasteResets;
  taste: TasteSignals;
  dismiss: (snack: GeneratedSnack) => void;
  undismiss: (snack: GeneratedSnack) => void;
  recordView: (snack: GeneratedSnack) => void;
  resetTaste: (what: 'saved' | 'logged' | 'viewed' | 'dismissed' | 'all') => void;
};

const UserContext = createContext<UserContextType | undefined>(undefined);

export const useUser = () => {
  const c = useContext(UserContext);
  if (!c) throw new Error('useUser must be used inside AppProvider');
  return c;
};

const kv = typeof window !== 'undefined' ? window.localStorage : (undefined as unknown as Storage);

const read = <T,>(key: string, fallback: T): T => {
  try { const v = kv.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
};
const write = (key: string, value: unknown) => {
  try { kv.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: keep working for this session */ }
};

const sessionFor = (id: string | null): Session | null => {
  if (!id) return null;
  if (id === GUEST) return { id, name: 'Guest' };
  const a = listAccounts(kv).find(x => x.id === id);
  return a ? { id: a.id, name: a.name, email: a.email } : null;
};

type UserData = {
  profile: UserProfile | null; loggedSnacks: LoggedSnack[]; snackCoins: number; challenges: Challenge[];
  challengesWeek: string; journalEntries: JournalEntry[]; saved: SavedSnack[]; history: HistoryEntry[];
  dismissed: TasteEvent[]; viewed: TasteEvent[]; tasteResets: TasteResets;
};
const loadData = (id: string | null): UserData => {
  const r = <T,>(k: DataKey, f: T) => (id ? read<T>(dataKey(id, k), f) : f);
  return {
    profile: normaliseProfile(r<UserProfile | null>('profile', null)), loggedSnacks: r('loggedSnacks', []), snackCoins: r('snackCoins', 0),
    challenges: r('challenges', []), challengesWeek: r('challengesWeek', ''), journalEntries: r('journalEntries', []),
    saved: r('saved', []), history: r('history', []),
    dismissed: r('dismissed', []), viewed: r('viewed', []), tasteResets: r('tasteResets', {}),
  };
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Theme: system by default; the class is also set before first paint in index.html.
  const [choice, setChoiceState] = useState<ThemeChoice>(() => (kv.getItem('ss.theme') as ThemeChoice) || 'system');
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq?.addEventListener('change', on);
    return () => mq?.removeEventListener('change', on);
  }, []);
  const dark = choice === 'dark' || (choice === 'system' && systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', dark ? '#111814' : '#f4f0e7'));
  }, [dark]);
  const setChoice = (c: ThemeChoice) => { setChoiceState(c); c === 'system' ? kv.removeItem('ss.theme') : kv.setItem('ss.theme', c); };

  // Account
  const [sessionId, setSessionId] = useState<string | null>(() => { migrateLegacy(kv); return getSession(kv); });
  const session = useMemo(() => sessionFor(sessionId), [sessionId]);
  const [data, setData] = useState<UserData>(() => loadData(sessionId));
  useEffect(() => { setData(loadData(sessionId)); }, [sessionId]);

  // Save each field under the signed-in account whenever it changes.
  const persist = useCallback(<K extends keyof UserData>(key: K, value: UserData[K]) => {
    setData(d => ({ ...d, [key]: value }));
    if (sessionId) write(dataKey(sessionId, key as DataKey), value);
  }, [sessionId]);
  const update = useCallback(<K extends keyof UserData>(key: K, fn: (v: UserData[K]) => UserData[K]) => {
    setData(d => {
      const value = fn(d[key]);
      if (sessionId) write(dataKey(sessionId, key as DataKey), value);
      return { ...d, [key]: value };
    });
  }, [sessionId]);

  const startSession = (id: string) => { setSession(kv, id); setSessionId(id); };

  const signUp = async (name: string, email: string, password: string) => {
    const a = await createAccount(kv, name, email, password);
    write(dataKey(a.id, 'profile'), emptyProfile(a.name));
    startSession(a.id);
  };
  const logInWith = async (email: string, password: string) => {
    const a = await logIn(kv, email, password);
    if (a) startSession(a.id);
    return !!a;
  };
  const continueAsGuest = () => {
    if (!read(dataKey(GUEST, 'profile'), null)) write(dataKey(GUEST, 'profile'), emptyProfile(''));
    startSession(GUEST);
  };
  const logOut = () => { setSession(kv, null); void forgetOfflineCopies(['home-picks']); setSessionId(null); }; // the next person's Home starts empty
  const deleteMyData = () => { if (sessionId) deleteAccountData(kv, sessionId); void forgetOfflineCopies(); setSessionId(null); };
  const downloadMyData = () => {
    if (!sessionId) return;
    const blob = new Blob([JSON.stringify(exportData(kv, sessionId), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: 'smart-snack-data.json' });
    a.click();
    URL.revokeObjectURL(url);
  };

  const streak = useMemo(() => healthyStreakDays(data.loggedSnacks), [data.loggedSnacks]);

  const setProfile = (p: UserProfile) => persist('profile', p);
  const updateProfile = (patch: Partial<UserProfile>) => update('profile', p => (p ? { ...p, ...patch } : p));

  const logSnack = (snack: SnackDetails, mood: LoggedSnack['mood'], satisfaction: number) => {
    const now = new Date().toISOString();
    // The log lives on this device whether or not there is a connection; "offline" only means its swap ideas wait.
    const offline = typeof navigator !== 'undefined' && !navigator.onLine;
    update('loggedSnacks', l => [{ id: `${now}-${Math.random().toString(36).slice(2, 7)}`, snack, timestamp: now, mood, satisfaction, ...(offline ? { offline } : {}) }, ...l]);
    const result = applySnackToChallenges(data.challenges, snack);
    persist('challenges', result.challenges);
    update('snackCoins', c => c + result.coins + (snack.classification === 'Healthy' ? 10 : 0));
  };
  const removeLog = (id: string) => update('loggedSnacks', l => l.filter(x => x.id !== id));
  const markLogsSynced = useCallback((ids: string[]) => update('loggedSnacks', l => markSynced(l, ids)), [update]);
  const updatePantry = (items: string[]) => updateProfile({ pantryItems: items });
  const addJournalEntry = (entry: JournalEntry) => update('journalEntries', j => [entry, ...j]);

  // Rule-based weekly challenges; a new set every Monday.
  const fetchChallenges = useCallback(() => {
    const week = weekId();
    if (data.profile && (data.challenges.length === 0 || data.challengesWeek !== week)) {
      persist('challenges', weeklyChallenges(data.profile));
      persist('challengesWeek', week);
    }
  }, [data.profile, data.challenges.length, data.challengesWeek, persist]);

  const isSaved = (s: GeneratedSnack) => data.saved.some(x => snackKey(x.snack) === snackKey(s));
  const toggleSave = (s: GeneratedSnack) => { const was = isSaved(s); update('saved', v => toggleSaved(v, s)); return !was; };
  const recordHistory = useCallback((e: Omit<HistoryEntry, 'id' | 'at'>) => {
    const at = new Date().toISOString();
    update('history', h => addHistory(h, { ...e, id: at, at }));
  }, [update]);
  const clearHistory = () => persist('history', []);

  const taste = useMemo(() => tasteSignals(data.saved, data.loggedSnacks, data.viewed, data.dismissed, data.tasteResets),
    [data.saved, data.loggedSnacks, data.viewed, data.dismissed, data.tasteResets]);
  const dismiss = (s: GeneratedSnack) => { if (tasteId(s)) update('dismissed', d => addTasteEvent(d, s)); };
  const undismiss = (s: GeneratedSnack) => update('dismissed', d => d.filter(x => snackKey(x.snack) !== snackKey(s)));
  const recordView = useCallback((s: GeneratedSnack) => {
    // Only the fields the list needs: a detail page carries ingredients and steps we don't need to keep twice.
    if (tasteId(s)) update('viewed', v => addTasteEvent(v, { name: s.name, brand: s.brand, code: s.code, snackId: s.snackId, kind: s.kind, grade: s.grade, classification: s.classification, reason: '', category: s.category }, 30));
  }, [update]);
  const resetTaste = (what: 'saved' | 'logged' | 'viewed' | 'dismissed' | 'all') => {
    const now = new Date().toISOString();
    if (what === 'saved' || what === 'logged') update('tasteResets', r => ({ ...r, [what]: now }));
    if (what === 'viewed' || what === 'dismissed') persist(what, []);
    if (what === 'all') { persist('tasteResets', { saved: now, logged: now }); persist('viewed', []); persist('dismissed', []); }
  };

  return (
    <ThemeContext.Provider value={{ choice, setChoice, dark }}>
      <UserContext.Provider value={{
        session, profile: data.profile, loggedSnacks: data.loggedSnacks, snackCoins: data.snackCoins, streak,
        challenges: data.challenges, journalEntries: data.journalEntries, saved: data.saved, history: data.history,
        signUp, logInWith, continueAsGuest, logOut, deleteMyData, downloadMyData, setProfile, updateProfile,
        logSnack, removeLog, markLogsSynced, updatePantry, addJournalEntry, fetchChallenges, toggleSave, isSaved, recordHistory, clearHistory,
        dismissed: data.dismissed, viewed: data.viewed, tasteResets: data.tasteResets, taste, dismiss, undismiss, recordView, resetTaste,
      }}>
        {children}
      </UserContext.Provider>
    </ThemeContext.Provider>
  );
};
