// Offline rules: what still works without the server and how the app says so. Everything personal (saved snacks,
// history, the log, settings, Your taste) lives in this browser, so it works offline as it is. Suggestions and search
// need the server; snack pages and photos you opened recently, and the last Home picks, are kept by the service worker.
import { useEffect, useState } from 'react';
import type { GeneratedSnack, HistoryEntry, LoggedSnack, SavedSnack, TasteEvent } from '../types';
import { apiUrl, isOffline } from './api';
import { snackKey } from './rules';

/** The service worker's cache of snack pages you opened (vite.config.ts, runtimeCaching). */
export const DETAILS_CACHE = 'snack-details';
/** Deletes the service worker's copies (vite.config.ts): the addresses they are kept under hold your diet and
 *  allergies. Workbox notes the same addresses in its own small database. */
export const forgetOfflineCopies = async (names = [DETAILS_CACHE, 'snack-photos', 'home-picks']): Promise<void> => {
    if (typeof caches === 'undefined') return;
    await Promise.all(names.map(n => caches.delete(n)));
    const db = indexedDB.open('workbox-expiration'); // emptied, not deleted: the service worker keeps it open
    db.onupgradeneeded = () => db.transaction?.abort(); // it didn't exist: don't create it
    db.onsuccess = () => {
        const clear = db.result.transaction('cache-entries', 'readwrite');
        clear.objectStore('cache-entries').clear();
        clear.oncomplete = () => db.result.close();
    };
};

/** A Home answer made this long before it arrived came from the saved copy, not the server. */
export const SAVED_EARLIER_MS = 2 * 60 * 1000;

/** Online according to the browser (navigator.onLine and its online/offline events). */
export const useOnline = (): boolean => {
    const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    useEffect(() => {
        const on = () => setOnline(true), off = () => setOnline(false);
        window.addEventListener('online', on);
        window.addEventListener('offline', off);
        return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
    }, []);
    return online;
};

export type ServerState = 'ok' | 'offline' | 'error';

/** What a page that needs the server should show: its results, the offline state, or an ordinary error. */
export const serverState = (online: boolean, error?: unknown, offlineError = false): ServerState =>
    !online || offlineError || isOffline(error) ? 'offline' : error ? 'error' : 'ok';

/** True when Home picks were made well before they arrived: the service worker answered with its saved copy. */
export const isSavedEarlier = (generatedAt: string | undefined, receivedAt: number): boolean => {
    const made = generatedAt ? Date.parse(generatedAt) : NaN;
    return Number.isFinite(made) && receivedAt - made > SAVED_EARLIER_MS;
};

/** Snacks you can still look at offline, without repeats: saved first, then recently opened, logged and suggested. */
export const offlineSnacks = (saved: SavedSnack[], viewed: TasteEvent[], logs: LoggedSnack[], history: HistoryEntry[], limit = 24): GeneratedSnack[] => {
    const seen = new Set<string>();
    const all = [...saved.map(s => s.snack), ...viewed.map(v => v.snack), ...logs.map(l => l.snack), ...history.flatMap(h => h.items)];
    return all.filter(s => !seen.has(snackKey(s)) && !!seen.add(snackKey(s))).slice(0, limit);
};

/** The snack a /snack/:id page is about, from what this device keeps (barcode, recipe or food id, or name). */
export const findLocalSnack = (id: string, snacks: GeneratedSnack[]): GeneratedSnack | undefined =>
    snacks.find(s => s.code === id || s.snackId === id) ?? snacks.find(s => s.name === id);

/** Log entries made offline whose swap ideas haven't loaded yet. The entries themselves never leave this device. */
export const pendingOffline = (logs: LoggedSnack[]): LoggedSnack[] => logs.filter(l => l.offline);

/** Clears the offline mark once the server-side part (swap ideas) has loaded for these entries. */
export const markSynced = (logs: LoggedSnack[], ids: string[]): LoggedSnack[] =>
    logs.map(l => (l.offline && ids.includes(l.id) ? { ...l, offline: undefined } : l));

/** Logged snacks worth suggesting a swap for: newest first, graded below A, one per snack, with an id the server knows. */
export const swapCandidates = (logs: LoggedSnack[], max = 3): LoggedSnack[] => {
    const seen = new Set<string>();
    return logs.filter(l => l.snack.grade !== 'A' && (l.snack.code || l.snack.snackId) && !seen.has(snackKey(l.snack)) && !!seen.add(snackKey(l.snack))).slice(0, max);
};

/** Is this product's page in the service worker's cache (opened recently)? False when there is no cache at all. */
export const hasCachedSnackPage = async (code: string, cacheStorage: CacheStorage | undefined = typeof caches === 'undefined' ? undefined : caches): Promise<boolean> => {
    if (!cacheStorage) return false;
    try {
        const cache = await cacheStorage.open(DETAILS_CACHE);
        return !!(await cache.match(apiUrl(`/api/snacks/${code}`), { ignoreSearch: true }));
    } catch {
        return false;
    }
};
