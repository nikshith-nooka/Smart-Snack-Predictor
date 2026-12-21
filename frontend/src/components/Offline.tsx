// Offline and install: the offline banner, the "you're offline" state for pages that need the server, the update
// prompt for a new version, and the install prompt.
import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useUser } from '../contexts/AppContext';
import { CheckCircle2Icon, ClockIcon, DownloadIcon, InfoIcon, RefreshIcon, XIcon } from '../constants';
import { isWaking, onWaking, retryWakingNow, WAKING_MESSAGE } from '../lib/api';
import { offlineSnacks, pendingOffline, useOnline } from '../lib/offline';
import { snackKey } from '../lib/rules';
import type { GeneratedSnack } from '../types';
import { Button, Card, EmptyState, SnackTile } from './ui';

/** A thin bar while the browser is offline, and a short "back online" note when it returns. */
export const OfflineBanner: React.FC = () => {
  const online = useOnline();
  const { loggedSnacks } = useUser();
  const pending = pendingOffline(loggedSnacks).length;
  const [wasOffline, setWasOffline] = useState(false);
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (!online) { setWasOffline(true); setBack(false); return; }
    if (wasOffline) {
      setBack(true);
      const t = setTimeout(() => { setBack(false); setWasOffline(false); }, 5000);
      return () => clearTimeout(t);
    }
  }, [online, wasOffline]);
  if (online && !back) return null;
  return (
    <div role="status" className={`sticky top-0 z-50 px-4 py-2 text-center text-sm font-medium md:top-[4.5rem] ${online ? 'bg-primary text-primary-foreground' : 'bg-foreground text-background'}`}>
      {online
        ? 'Back online. Suggestions and search work again.'
        : <>You're offline. Saved snacks, your log, settings and Your taste still work.{pending > 0 && ` ${pending} ${pending === 1 ? 'snack' : 'snacks'} logged offline, kept on this device.`}</>}
    </div>
  );
};

/** While the hosted model starts after a quiet spell: requests retry by themselves every few seconds, and Retry asks now. */
export const WakingBanner: React.FC = () => {
  const waking = useSyncExternalStore(onWaking, isWaking);
  const online = useOnline();
  if (!waking || !online) return null;
  return (
    <div role="status" className="sticky top-0 z-50 flex items-center justify-center gap-3 bg-foreground px-4 py-2 text-sm text-background md:top-[4.5rem]">
      <ClockIcon className="h-4 w-4 shrink-0" />
      <p><span className="font-semibold">{WAKING_MESSAGE}</span><span className="hidden sm:inline">. Your snacks load by themselves.</span></p>
      <button type="button" onClick={retryWakingNow} className="press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-tile bg-background px-3 font-semibold text-foreground">
        <RefreshIcon className="h-4 w-4" />Retry
      </button>
    </div>
  );
};

/** For pages that need the server: what you can still look at, instead of an error. */
export const OfflineState: React.FC<{ online: boolean; onOpen: (s: GeneratedSnack) => void; onRetry?: () => void; what?: string }> = ({ online, onOpen, onRetry, what = 'Suggestions and search need a connection.' }) => {
  const { saved, viewed, loggedSnacks, history } = useUser();
  const snacks = useMemo(() => offlineSnacks(saved, viewed, loggedSnacks, history, 12), [saved, viewed, loggedSnacks, history]);
  return (
    <section aria-labelledby="offline-title" className="rounded-card bg-sand p-4 md:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <InfoIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h2 id="offline-title" className="font-display text-lg font-semibold">
            {online ? "We can't reach the snack service: showing your saved and recent snacks" : "You're offline: showing your saved and recent snacks"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{what} Snacks you opened recently still open, with their photos.</p>
        </div>
        {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} className="!bg-surface"><RefreshIcon className="h-4 w-4" />Try again</Button>}
      </div>
      {snacks.length ? (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">{snacks.map(s => <SnackTile key={snackKey(s)} snack={s} onOpen={() => onOpen(s)} />)}</div>
      ) : <div className="mt-4"><EmptyState title="Nothing saved on this device yet" body="Snacks you save, open or log are kept here, so you can come back to them offline." /></div>}
    </section>
  );
};

/** Asks before switching to a new version, and says once when the app is ready to work offline. */
export const UpdatePrompt: React.FC = () => {
  const { needRefresh: [needRefresh, setNeedRefresh], offlineReady: [offlineReady, setOfflineReady], updateServiceWorker } = useRegisterSW();
  if (!needRefresh && !offlineReady) return null;
  return (
    <div role="status" className="fixed inset-x-4 bottom-24 z-[65] mx-auto max-w-md md:bottom-6">
      <Card className="flex items-start gap-3 p-4 shadow-float">
        {needRefresh ? <RefreshIcon className="mt-0.5 h-5 w-5 shrink-0 text-primary" /> : <CheckCircle2Icon className="mt-0.5 h-5 w-5 shrink-0 text-ok" />}
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold">{needRefresh ? 'A new version of Smart Snack is ready' : 'Smart Snack now works offline'}</p>
          <p className="text-muted-foreground">{needRefresh ? 'Reload to use it. Your saved snacks and log stay as they are.' : 'Saved snacks, your log and recently opened snacks open without a connection.'}</p>
          {needRefresh && <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => updateServiceWorker(true)}>Reload</Button><Button size="sm" variant="ghost" onClick={() => setNeedRefresh(false)}>Later</Button></div>}
        </div>
        <button type="button" aria-label="Dismiss" onClick={() => { setNeedRefresh(false); setOfflineReady(false); }} className="grid h-8 w-8 place-items-center rounded-full hover:bg-sand"><XIcon className="h-4 w-4" /></button>
      </Card>
    </div>
  );
};

// ---------- install ----------
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let deferred: InstallEvent | null = null;
let installed = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
if (typeof window !== 'undefined') {
  // Chrome fires this only when the app can be installed; kept so the button can show the browser's own prompt later.
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as InstallEvent; emit(); });
  window.addEventListener('appinstalled', () => { deferred = null; installed = true; emit(); });
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useInstall = () => {
  const state = useSyncExternalStore(subscribe, () => (installed ? 'installed' : deferred ? 'ready' : 'unavailable'));
  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    if (outcome === 'accepted') deferred = null;
    emit();
  };
  return { state, install };
};

const DISMISS_KEY = 'ss.installDismissed';

/** A dismissible invitation to install, shown only when the browser says the app can be installed. */
export const InstallCard: React.FC<{ always?: boolean }> = ({ always }) => {
  const { state, install } = useInstall();
  const [hidden, setHidden] = useState(() => !always && localStorage.getItem(DISMISS_KEY) === '1');
  if (state === 'installed' && always) return <p className="text-sm text-muted-foreground">Smart Snack is installed on this device.</p>;
  if (state !== 'ready' || hidden) return always ? <p className="text-sm text-muted-foreground">Your browser hasn't offered to install Smart Snack here. In Chrome or Edge, use Install in the address bar or the browser menu.</p> : null;
  return (
    <Card tone={always ? 'surface' : 'sand'} className={always ? '' : 'mt-6 flex flex-wrap items-center gap-3 p-4'}>
      {!always && <DownloadIcon className="h-5 w-5 shrink-0 text-primary" />}
      <p className="min-w-0 flex-1 text-sm"><span className="font-semibold">Install Smart Snack</span> to open it like an app. Your saved snacks and log work offline either way.</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={install}><DownloadIcon className="h-4 w-4" />Install</Button>
        {!always && <Button size="sm" variant="ghost" onClick={() => { localStorage.setItem(DISMISS_KEY, '1'); setHidden(true); }}>Not now</Button>}
      </div>
    </Card>
  );
};
