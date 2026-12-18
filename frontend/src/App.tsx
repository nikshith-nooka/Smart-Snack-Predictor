import React, { Suspense, lazy, useEffect, useRef } from 'react';
import { BrowserRouter, Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { AboutPage } from './components/AboutPage';
import { PageMeta } from './components/PageMeta';
import { useUser } from './contexts/AppContext';
import {
  ChallengesPage, ComparePage, DiscoverPage, HistoryPage, HomePage, IdeasPage, JournalPage, LogPage, MorePage, PageNotFound,
  PantryPage, SavedPage, ScanPage, SettingsPage, SnackDetailPage,
} from './components/AppPages';
import { AuthPage, SetupPage, WelcomePage } from './components/Onboarding';
import { OfflineBanner, UpdatePrompt, WakingBanner } from './components/Offline';
import { Loading } from './components/ui';
import { GridIcon, HeartIcon, HomeIcon, LeafIcon, ScanIcon, SearchIcon, SettingsIcon, SparklesIcon } from './constants';

const StatsPage = lazy(() => import('./components/StatsPage'));

const TABS = [
  { to: '/home', label: 'Home', icon: HomeIcon },
  { to: '/discover', label: 'Discover', icon: SearchIcon },
  { to: '/scan', label: 'Scan', icon: ScanIcon, center: true },
  { to: '/saved', label: 'Saved', icon: HeartIcon },
  { to: '/more', label: 'More', icon: GridIcon },
];
const TOP = [
  { to: '/home', label: 'Home' }, { to: '/discover', label: 'Discover' }, { to: '/ideas', label: 'Ideas' },
  { to: '/saved', label: 'Saved' }, { to: '/log', label: 'Log' }, { to: '/more', label: 'More' },
];
// "More" alone doesn't say where a link goes (Lighthouse link-text); screen readers hear "More pages".
const navText = (label: string) => <>{label}{label === 'More' && <span className="sr-only"> pages</span>}</>;
const MORE_ROUTES = ['/more', '/ideas', '/journal', '/pantry', '/compare', '/log', '/history', '/stats', '/challenges', '/settings'];

const MainLayout: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const inMore = MORE_ROUTES.some(r => pathname.startsWith(r));
  return (
    <div className="min-h-dvh bg-background">
      <a href="#main" className="sr-only z-[80] rounded-full bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>

      {/* Desktop and tablet: top pill navigation. */}
      <header className="sticky top-0 z-40 hidden border-b border-line/60 bg-background/90 backdrop-blur md:block">
        <div className="mx-auto flex h-[4.5rem] max-w-6xl items-center gap-4 px-6">
          <Link to="/home" className="flex items-center gap-2 font-display text-lg font-bold text-primary">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-primary-foreground"><LeafIcon className="h-5 w-5" /></span>
            <span className="hidden lg:inline">Smart Snack</span>
          </Link>
          <nav aria-label="Main" className="flex flex-1 items-center gap-1">
            {TOP.map(t => (
              <NavLink key={t.to} to={t.to} className={({ isActive }) => `rounded-full px-4 py-2 text-sm font-semibold transition-colors ${isActive || (t.to === '/more' && inMore && !TOP.some(x => x.to !== '/more' && pathname.startsWith(x.to))) ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-sand hover:text-foreground'}`}>{navText(t.label)}</NavLink>
            ))}
          </nav>
          <NavLink to="/ideas" className="hidden items-center gap-2 rounded-full bg-sand px-4 py-2 text-sm font-semibold lg:inline-flex"><SparklesIcon className="h-4 w-4" />Get ideas</NavLink>
          <NavLink to="/scan" className="press inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground"><ScanIcon className="h-4 w-4" />Scan</NavLink>
          <NavLink to="/settings" aria-label="Settings" className="grid h-10 w-10 place-items-center rounded-full hover:bg-sand"><SettingsIcon /></NavLink>
        </div>
      </header>

      <OfflineBanner />
      <WakingBanner />
      <UpdatePrompt />

      <main id="main" className="mx-auto max-w-6xl px-4 pb-32 pt-5 md:px-6 md:pb-16 md:pt-8">
        <Suspense fallback={<Loading />}><Outlet /></Suspense>
        <p className="mt-12 text-center text-xs text-muted-foreground">
          Health grades: trained model. Moods: keyword rules + trained model. <Link to="/about" className="underline hover:text-foreground">How they work</Link>
        </p>
      </main>

      {/* Phones: bottom tab bar with the raised scan button. */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-line/60 bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        <div className="mx-auto grid h-[4.75rem] max-w-md grid-cols-5 items-center px-2">
          {TABS.map(({ to, label, icon: Icon, center }) => (
            <NavLink key={to} to={to} aria-label={center ? 'Scan a snack' : undefined}
              className={({ isActive }) => {
                const on = isActive || (to === '/more' && inMore);
                return center ? 'flex justify-center' : `flex flex-col items-center gap-1 text-[0.7rem] font-semibold ${on ? 'text-primary' : 'text-muted-foreground'}`;
              }}>
              {({ isActive }) => center
                ? <span className={`press -mt-7 grid h-16 w-16 place-items-center rounded-full bg-accent text-accent-foreground shadow-float ring-4 ring-background ${isActive ? 'scale-105' : ''}`}><Icon className="h-7 w-7" /></span>
                : <><span className={`grid h-8 w-12 place-items-center rounded-full transition-colors ${isActive || (to === '/more' && inMore) ? 'bg-primary-soft' : ''}`}><Icon className={`h-5 w-5 ${to === '/saved' && isActive ? 'fill-current' : ''}`} /></span>{navText(label)}</>}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
};

/** Only same-site paths: `?next=//evil.example` or `?next=https://…` must not become a redirect. */
export const safeNext = (raw: string | null | undefined): string =>
  raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : '/home';

/** Signed in (or guest) and set up: the app. Arriving logged out: the log-in page, which comes back here afterwards.
 * Logging out or deleting your data here (the session ends while the app is open): the start page. */
const Protected: React.FC = () => {
  const { session, profile } = useUser();
  const { pathname, search } = useLocation();
  const hadSession = useRef(!!session);
  if (session) hadSession.current = true;
  const here = pathname + search;
  if (!session) return <Navigate to={hadSession.current ? '/' : `/login?next=${encodeURIComponent(here)}`} replace />;
  if (!profile?.setupDone) return <Navigate to="/setup" replace state={{ from: here }} />;
  return <MainLayout />;
};

/** Welcome, log in, sign up. Once a session starts (log in, sign up or guest), this is the one place that moves
 * the person on: to `?next=` (setup first if needed), else Home. */
const PublicOnly: React.FC<{ children: React.ReactElement }> = ({ children }) => {
  const { session, profile } = useUser();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  if (session) return profile?.setupDone ? <Navigate to={next} replace /> : <Navigate to="/setup" replace state={{ from: next }} />;
  return children;
};

/** Pages open to everyone (404, About): inside the app's frame when set up, otherwise on their own. */
const OpenLayout: React.FC = () => {
  const { session, profile } = useUser();
  if (session && profile?.setupDone) return <MainLayout />;
  return (
    <main id="main" className="mx-auto min-h-dvh max-w-3xl bg-background px-5 py-8">
      <Suspense fallback={<Loading />}><Outlet /></Suspense>
    </main>
  );
};

const SetupGate: React.FC = () => {
  const { session } = useUser();
  return session ? <SetupPage /> : <Navigate to="/" replace />;
};

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <PageMeta />
      <Routes>
        <Route path="/" element={<PublicOnly><WelcomePage /></PublicOnly>} />
        <Route path="/signup" element={<PublicOnly><AuthPage mode="signup" /></PublicOnly>} />
        <Route path="/login" element={<PublicOnly><AuthPage mode="login" /></PublicOnly>} />
        <Route path="/setup" element={<SetupGate />} />
        <Route element={<Protected />}>
          <Route path="/home" element={<HomePage />} />
          <Route path="/dashboard" element={<Navigate to="/home" replace />} />
          <Route path="/discover" element={<DiscoverPage />} />
          <Route path="/ideas" element={<IdeasPage />} />
          <Route path="/generator" element={<Navigate to="/ideas" replace />} />
          <Route path="/scan" element={<ScanPage />} />
          <Route path="/scanner" element={<Navigate to="/scan" replace />} />
          <Route path="/snack/:snackId" element={<SnackDetailPage />} />
          <Route path="/saved" element={<SavedPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/log" element={<LogPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/analytics" element={<Navigate to="/stats" replace />} />
          <Route path="/pantry" element={<PantryPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/challenges" element={<ChallengesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/more" element={<MorePage />} />
        </Route>
        <Route element={<OpenLayout />}>
          <Route path="/about" element={<AboutPage />} />
          <Route path="*" element={<PageNotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
