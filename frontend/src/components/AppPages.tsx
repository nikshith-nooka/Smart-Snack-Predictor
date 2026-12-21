import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTheme, useUser, type ThemeChoice } from '../contexts/AppContext';
import {
  AlertTriangleIcon, BarChartIcon, ChevronLeftIcon, BookOpenIcon, CameraIcon, CheckCircle2Icon, ChevronRightIcon, ClockIcon, DownloadIcon, FlameIcon,
  HeartIcon, HistoryIcon, InfoIcon, LeafIcon, LogOutIcon, MicIcon, MonitorIcon, MoonIcon, PackageIcon, PlusIcon, ScaleIcon, ScanIcon,
  RefreshIcon, SearchIcon, SettingsIcon, SlidersIcon, SparklesIcon, SunIcon, Trash2Icon, TrophyIcon, XIcon,
} from '../constants';
import {
  analyzeJournalEntry, avoidList, classifySnackFromImage, compareInput, compareSnacks, daySeed, discover, generatePantrySnacks,
  generateSnackSuggestions, getCollections, getSnackDetails, getSwaps, getTasteSummary, getTodaysPicks, isOffline, predictLabel, searchSnacks, WAKING_MESSAGE,
} from '../lib/api';
import type { CompareInput, DiscoverResult, NutrientInput, TasteFeature } from '../lib/api';
import { findLocalSnack, hasCachedSnackPage, isSavedEarlier, offlineSnacks, pendingOffline, swapCandidates, useOnline } from '../lib/offline';
import { InstallCard, OfflineState } from './Offline';
import { amount, avoidProblem, CATEGORIES, categoryLabel, dailyCalorieGoal, hasTaste, labelProblem, snackCalories, snackKey, whyThisPick } from '../lib/rules';
import type { ActivityLevel, Category, GeneratedSnack, Grade, HistoryEntry, Mood, ScanResult, SearchNotes, SnackDetails, SortOrder, Swap, UserProfile } from '../types';
import { GUEST } from '../lib/accounts';
import { loadHistory } from '../lib/server';
import { ErrorText,
  Button, CalorieGauge, Card, Chip, EmptyState, ErrorState, Field, GradeBadge, GradeScale, IconButton, Loading, Notice, PageHeader,
  SaveButton, Section, Segmented, SnackPhoto, SnackRow, SnackTile, Spinner, TileSkeleton, Toggle, inputClass, kindLabel, useToast,
  SourceTag,
} from './ui';
import { PreferenceFields } from './Onboarding';
import { canRecord, cleanTranscript, loadTranscriber, toSamples } from '../lib/voice';


const MOODS: Mood[] = ['Happy', 'Calm', 'Energetic', 'Neutral', 'Tired', 'Stressed', 'Sad'];
const fmt = (v?: number | null) => (v == null ? '–' : String(Math.round(v * 10) / 10));
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** Products open by barcode, recipes and foods by id; pairings and typed labels carry their data along. */
export const useOpenSnack = () => {
  const navigate = useNavigate();
  return useCallback((snack: GeneratedSnack, extra?: { mood?: Mood }) => {
    if (snack.code) navigate(`/snack/${snack.code}`, { state: extra });
    else if (snack.snackId) navigate(`/snack/${encodeURIComponent(snack.snackId)}`, { state: extra });
    else navigate(`/snack/${encodeURIComponent(snack.name)}`, { state: { ...extra, snack } });
  }, [navigate]);
};

/** Load data with loading, error and retry states. */
function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  // offline: the request never reached the server, so pages show what this device keeps instead of an error.
  const [state, setState] = useState<{ data?: T; error?: string; offline?: boolean; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setState(s => ({ data: s.data, loading: true }));
    fn().then(data => live && setState({ data, loading: false }), e => live && setState({ error: errorText(e), offline: isOffline(e), loading: false }));
    return () => { live = false; };
  }, [...deps, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, retry: () => setTick(t => t + 1) };
}

const Rail: React.FC<{ children: React.ReactNode; label: string }> = ({ children, label }) => (
  <div className="rail md:grid md:grid-cols-3 md:overflow-visible lg:grid-cols-5" role="list" aria-label={label}>{children}</div>
);
const RailItem: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div role="listitem" className="flex w-[46vw] max-w-[14rem] shrink-0 md:w-auto md:max-w-none">{children}</div>
);

const SnackRail: React.FC<{ label: string; load: { data?: GeneratedSnack[]; error?: string; loading: boolean; retry: () => void }; empty?: React.ReactNode; count?: number; extra?: { mood?: Mood }; onDismiss?: (s: GeneratedSnack) => void }> = ({ label, load, empty, count = 5, extra, onDismiss }) => {
  const open = useOpenSnack();
  if (load.error) return <ErrorState message={load.error} onRetry={load.retry} />;
  if (load.loading && !load.data) return <Rail label={label}>{Array.from({ length: count }, (_, i) => <RailItem key={i}><TileSkeleton className="w-full" /></RailItem>)}</Rail>;
  if (!load.data?.length) return <>{empty}</>;
  return <Rail label={label}>{load.data.map(s => <RailItem key={snackKey(s)}><SnackTile snack={s} onOpen={() => open(s, extra)} onDismiss={onDismiss && (() => onDismiss(s))} /></RailItem>)}</Rail>;
};

/** "Not for me": remembered for this account, so it stops being suggested; undo it in Settings → Your taste. */
const useDismiss = () => {
  const { dismiss } = useUser();
  const toast = useToast();
  return (s: GeneratedSnack) => { dismiss(s); toast("Got it. We'll suggest fewer like this.", 'info'); };
};

// =================================================================================
// HOME
// =================================================================================

export const HomePage = () => {
  const { profile, session, loggedSnacks, snackCoins, streak, fetchChallenges, challenges, saved, history, recordHistory, taste } = useUser();
  const notForMe = useDismiss();
  const navigate = useNavigate();
  const open = useOpenSnack();
  const [query, setQuery] = useState('');
  const p = profile!;
  const key = JSON.stringify([p.dietaryPreferences, p.allergies, p.exclusions, p.goals]);
  const avoid = avoidList(p);

  const online = useOnline();
  // receivedAt vs the server's generated_at tells a fresh answer from the copy the service worker kept.
  const picks = useLoad(() => getTodaysPicks(p, taste).then(r => ({ ...r, receivedAt: Date.now() })), [key, JSON.stringify(taste), online]);
  const savedEarlier = !!picks.data && isSavedEarlier(picks.data.generatedAt, picks.data.receivedAt);
  useEffect(() => {
    if (picks.data?.items.length && !savedEarlier) recordHistory({ source: 'Home', label: "Today's picks", items: picks.data.items, rules: picks.data.rules });
  }, [picks.data, savedEarlier, recordHistory]);
  const inspiration = useLoad(() => discover({ category: 'homemade', sort: 'shuffle', seed: daySeed(), diets: p.dietaryPreferences, avoid, limit: 12 }).then(r => {
    // Respect the Eat Healthier goal, then prefer a recipe that has a photo.
    const ok = p.goals.includes('Eat Healthier') ? r.items.filter(s => s.grade === 'A' || s.grade === 'B') : r.items;
    const pool = ok.length ? ok : r.items;
    return pool.find(s => s.imageUrl) ?? pool[0] ?? null;
  }), [key, online]);
  const favourites = p.favouriteCategories.filter(c => c !== 'homemade').slice(0, 2);
  const fav1 = useLoad(() => favourites[0] ? discover({ category: favourites[0], diets: p.dietaryPreferences, avoid, limit: 5 }).then(r => r.items) : Promise.resolve([]), [key, favourites[0], online]);
  const fav2 = useLoad(() => favourites[1] ? discover({ category: favourites[1], diets: p.dietaryPreferences, avoid, limit: 5 }).then(r => r.items) : Promise.resolve([]), [key, favourites[1], online]);
  const widely = useLoad(() => discover({ sort: 'widely_sold', diets: p.dietaryPreferences, avoid, limit: 5 }).then(r => r.items), [key, online]);

  useEffect(() => { fetchChallenges(); }, [fetchChallenges]);
  const caloriesToday = useMemo(() => {
    const today = new Date().toDateString();
    return loggedSnacks.filter(l => new Date(l.timestamp).toDateString() === today).reduce((a, l) => a + snackCalories(l.snack), 0);
  }, [loggedSnacks]);
  const goal = dailyCalorieGoal(p);
  const recent = useMemo(() => {
    const seen = new Set<string>();
    return history.filter(h => h.source !== 'Home').flatMap(h => h.items).filter(s => !seen.has(snackKey(s)) && seen.add(snackKey(s))).slice(0, 5);
  }, [history]);
  const active = challenges.find(c => !c.isCompleted);
  // One message when the service can't be reached, not one per section; the local sections stay.
  const loads = [picks, inspiration, fav1, fav2, widely];
  const offline = !online || loads.some(l => l.offline);
  const failed = offline ? undefined : loads.find(l => l.error)?.error;
  const stale = !!picks.data && (savedEarlier || offline);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const name = p.name || (session?.id !== 'guest' ? session?.name : '') || '';

  return (
    <div>
      <header className="flex items-center gap-3">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent font-display text-lg font-bold text-accent-foreground" aria-hidden="true">{(name || 'S').charAt(0).toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold md:text-3xl">{hello}{name ? `, ${name.split(' ')[0]}` : ''}</h1>
          <p className="text-sm text-muted-foreground">Here's what fits you today.</p>
        </div>
        <Link to="/settings" aria-label="Settings" className="press grid h-11 w-11 place-items-center rounded-full bg-surface shadow-lift md:hidden"><SettingsIcon /></Link>
      </header>

      <form role="search" className="mt-5" onSubmit={e => { e.preventDefault(); navigate(`/discover${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`); }}>
        <label htmlFor="home-search" className="sr-only">Search snacks</label>
        <div className="flex items-center gap-2 rounded-tile bg-sand py-1.5 pl-5 pr-1.5">
          <SearchIcon className="h-5 w-5 text-muted-foreground" />
          <input id="home-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search snacks, brands or ingredients" className="min-w-0 flex-1 bg-transparent py-2 placeholder:text-muted-foreground focus:outline-none" />
          <button type="submit" aria-label="Search" className="press grid h-10 w-10 place-items-center rounded-tile bg-primary text-primary-foreground"><ChevronRightIcon /></button>
        </div>
      </form>

      <div className="rail mt-4" aria-label="Categories">
        {CATEGORIES.map(c => <Chip key={c.id} onClick={() => navigate(`/discover?c=${c.id}`)} selected={false}>{c.label}</Chip>)}
      </div>

      <InstallCard />

      {failed && <div className="mt-6"><ErrorState message={failed} onRetry={() => loads.forEach(l => l.error && l.retry())} /></div>}

      <div className="mt-6 grid gap-4 md:grid-cols-[1.4fr_1fr]">
        {/* Daily inspiration: one homemade recipe a day, chosen by the date. */}
        {offline || failed ? null : (
          <Card tone="forest" className="relative overflow-hidden">
            {inspiration.loading && !inspiration.data ? <div className="h-56 animate-pulse bg-primary" /> : inspiration.data ? (
              <div className="grid h-full sm:grid-cols-2">
                <div className="aspect-[4/3] sm:aspect-auto"><SnackPhoto snack={inspiration.data} eager /></div>
                <div className="flex flex-col p-5">
                  <p className="text-sm font-medium">Today's homemade idea</p>
                  <h2 className="mt-1 text-2xl font-bold leading-tight">{inspiration.data.name}</h2>
                  <p className="mt-2 text-sm opacity-85">{inspiration.data.reason}</p>
                  <div className="mt-auto flex items-center gap-3 pt-4">
                    <GradeBadge grade={inspiration.data.grade} />
                    <Button variant="accent" size="sm" onClick={() => open(inspiration.data!)}>See the recipe</Button>
                  </div>
                </div>
              </div>
            ) : <p className="p-5">No recipe fits your diet and what you avoid. You can change them in Settings.</p>}
          </Card>
        )}

        <Card className="p-5">
          <h2 className="text-lg font-semibold">Today</h2>
          {goal ? (
            <div className="relative mx-auto mt-1 flex max-w-[15rem] flex-col items-center">
              <CalorieGauge value={caloriesToday} goal={goal} />
              <div className="absolute bottom-0 text-center">
                <p className="tabular font-display text-3xl font-bold">{caloriesToday}<span className="text-base font-semibold"> kcal</span></p>
                <p className="text-sm text-muted-foreground">from snacks · estimate {goal} a day</p>
              </div>
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground"><span className="tabular font-display text-2xl font-bold text-foreground">{caloriesToday} kcal</span> logged today. <Link to="/settings#about-you" className="font-semibold text-primary underline">Add your age, height and weight</Link> to see a daily estimate.</p>
          )}
          <dl className="mt-4 grid grid-cols-2 gap-3 text-center">
            <div className="rounded-tile bg-sand p-3"><dt className="text-xs text-muted-foreground">Healthy streak</dt><dd className="tabular font-display text-xl font-bold">{streak} {streak === 1 ? 'day' : 'days'}</dd></div>
            <div className="rounded-tile bg-sand p-3"><dt className="text-xs text-muted-foreground">SnackCoins</dt><dd className="tabular font-display text-xl font-bold">{snackCoins}</dd></div>
          </dl>
          {active && (
            <Link to="/challenges" className="mt-3 flex items-center gap-3 rounded-tile p-2 hover:bg-sand">
              <TrophyIcon className="h-5 w-5 text-accent" />
              <span className="flex-1 text-sm"><span className="line-clamp-1 font-medium">{active.description}</span>
                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-sand"><span className="block h-full rounded-full bg-accent" style={{ width: `${(active.progress / active.goal) * 100}%` }} /></span></span>
              <span className="tabular text-xs text-muted-foreground">{active.progress}/{active.goal}</span>
            </Link>
          )}
        </Card>
      </div>

      {offline && <div className="mt-6"><OfflineState online={online} onOpen={s => open(s)} onRetry={online ? () => loads.forEach(l => l.error && l.retry()) : undefined} /></div>}

      {/* Offline, the service worker may still answer with the last picks it kept: shown, and marked as such. */}
      {(!offline || stale) && !failed && (
      <Section title="Picked for you" to="/ideas" linkText="More ideas">
        {stale && <p className="-mt-1 mb-3 inline-flex items-center gap-2 rounded-full bg-sand px-3 py-1 text-sm font-semibold"><ClockIcon className="h-4 w-4" />Saved earlier, may be out of date{picks.data?.generatedAt ? ` (${when(picks.data.generatedAt)})` : ''}</p>}
        {picks.data?.rules && !stale && <p className="-mt-1 mb-3 text-sm text-muted-foreground">Ranked by health grade and your answers{hasTaste(taste) ? ', then nudged by what you save, log, open or skip' : ''}. <Link to="/settings#taste" className="font-semibold text-primary underline">Your taste</Link></p>}
        <SnackRail label="Picked for you" load={{ ...picks, data: picks.data?.items }} onDismiss={stale ? undefined : notForMe}
          empty={<EmptyState icon={<SparklesIcon />} title="Nothing fits yet" body="No snack matches your diet and everything you avoid. Loosen one in Settings." action={<Button onClick={() => navigate('/settings')}>Open Settings</Button>} />} />
      </Section>
      )}

      {!offline && !failed && <>

      {favourites[0] && <Section title={categoryLabel(favourites[0])} to={`/discover?c=${favourites[0]}`}><SnackRail label={categoryLabel(favourites[0])} load={fav1} /></Section>}
      {favourites[1] && <Section title={categoryLabel(favourites[1])} to={`/discover?c=${favourites[1]}`}><SnackRail label={categoryLabel(favourites[1])} load={fav2} /></Section>}

      <Section title="Widely sold" to="/discover?sort=widely_sold">
        <p className="-mt-1 mb-3 text-sm text-muted-foreground">Listed under the most barcodes in Open Food Facts, best grade first among equals.</p>
        <SnackRail label="Widely sold" load={widely} />
      </Section>
      </>}

      {recent.length > 0 && (
        <Section title="Recently suggested" to="/history" linkText="History">
          <Rail label="Recently suggested">{recent.map(s => <RailItem key={snackKey(s)}><SnackTile snack={s} onOpen={() => open(s)} /></RailItem>)}</Rail>
        </Section>
      )}

      <Section title="Saved" to="/saved">
        {saved.length ? <Rail label="Saved">{saved.slice(0, 5).map(x => <RailItem key={snackKey(x.snack)}><SnackTile snack={x.snack} onOpen={() => open(x.snack)} /></RailItem>)}</Rail>
          : <EmptyState icon={<HeartIcon />} title="Nothing saved yet" body="Tap the heart on any snack to keep it here." />}
      </Section>
    </div>
  );
};

// =================================================================================
// DISCOVER
// =================================================================================

const SORTS: { value: SortOrder; label: string }[] = [
  { value: 'relevance', label: 'Best match' },
  { value: 'best', label: 'Best grade' }, { value: 'protein', label: 'Most protein' }, { value: 'fibre', label: 'Most fibre' },
  { value: 'less_sugar', label: 'Least sugar' }, { value: 'fewer_calories', label: 'Fewest calories' }, { value: 'widely_sold', label: 'Widely sold' },
  { value: 'for_you', label: 'For you' },
];
const PAGE = 24;

/** What the search understood, in words: typo fixes, synonyms, and what it left out. */
const SearchNote: React.FC<{ notes?: SearchNotes | null }> = ({ notes }) => {
  if (!notes) return null;
  // A misspelt "without" is named on the leaving-out line, not as a word the results are for.
  const all = Object.entries(notes.corrected), fixes = all.filter(([, f]) => f !== 'without'), syns = Object.entries(notes.synonyms);
  const readAs = all.filter(([, f]) => f === 'without').map(([typed]) => ` (read "${typed}" as "without")`).join('');
  if (!fixes.length && !syns.length && !notes.without.length && !notes.diets.length) return null;
  return (
    <ul className="mb-3 space-y-1 text-sm text-muted-foreground">
      {fixes.map(([typed, fixed]) => <li key={typed}>Showing results for <strong className="text-foreground">{fixed}</strong> (you typed "{typed}").</li>)}
      {syns.map(([word, other]) => <li key={word}>"{word}" also finds {other.map(o => `"${o}"`).join(' and ')}.</li>)}
      {notes.without.length > 0 && <li>Leaving out anything that lists {notes.without.join(', ')}, checked like an allergy{readAs}.</li>}
      {notes.diets.includes('Gluten-Free') && <li>Only products labelled gluten-free.</li>}
    </ul>
  );
};

export const DiscoverPage = () => {
  const { profile, taste } = useUser();
  const open = useOpenSnack();
  const online = useOnline();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = (params.get('c') ?? '') as Category | '';
  const collection = params.get('col') ?? '';
  // With search words the default order is the best match; without, the best grade.
  const sort = (params.get('sort') ?? (q ? 'relevance' : 'best')) as SortOrder;
  const mine = params.get('mine') !== '0';
  const [text, setText] = useState(q);
  const [items, setItems] = useState<GeneratedSnack[]>([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<Pick<DiscoverResult, 'search' | 'collection'>>({});
  const [state, setState] = useState<{ loading: boolean; error?: string; offline?: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  const collections = useLoad(() => getCollections(), [online]);
  const p = profile!;
  useEffect(() => setText(q), [q]);

  const setMany = (patch: Record<string, string | null>) => {
    const n = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    setParams(n, { replace: true });
  };
  const set = (k: string, v: string | null) => setMany({ [k]: v });
  const filters = { q, category, collection, sort, diets: mine ? p.dietaryPreferences : [], avoid: mine ? avoidList(p) : [], taste: sort === 'for_you' ? taste : undefined };

  const load = (offset: number) => {
    setState({ loading: true });
    discover({ ...filters, limit: PAGE, offset })
      .then(r => { setItems(prev => (offset ? [...prev, ...r.items] : r.items)); setTotal(r.total); setMeta({ search: r.search, collection: r.collection }); setState({ loading: false }); })
      .catch(e => setState({ loading: false, error: errorText(e), offline: isOffline(e) }));
  };
  useEffect(() => { load(0); }, [q, category, collection, sort, mine, tick, online, JSON.stringify(filters.diets), JSON.stringify(filters.avoid), JSON.stringify(filters.taste)]); // eslint-disable-line react-hooks/exhaustive-deps
  const offline = !online || !!state.offline;

  // Rendered twice (the phone's filter panel and the desktop sidebar), so each copy gets its own field id.
  const filterPanel = (where: 'panel' | 'side') => (
    <div className="space-y-6">
      <div>
        <h2 className="mb-2 text-sm font-semibold">Category</h2>
        <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch">
          <Chip selected={!category && !collection} onClick={() => setMany({ c: null, col: null })} className="md:justify-start">All snacks</Chip>
          {CATEGORIES.map(c => <Chip key={c.id} selected={category === c.id} onClick={() => setMany({ c: c.id, col: null })} className="md:justify-start">{c.label}</Chip>)}
        </div>
      </div>
      {collections.data && collections.data.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold">Collections</h2>
          <div className="flex flex-wrap gap-2 md:flex-col md:items-stretch">
            {collections.data.map(c => <Chip key={c.id} selected={collection === c.id} onClick={() => setMany({ col: collection === c.id ? null : c.id, c: null })} className="md:justify-start">{c.title}</Chip>)}
          </div>
        </div>
      )}
      <div>
        <label htmlFor={`sort-${where}`} className="mb-2 block text-sm font-semibold">Sort by</label>
        <select id={`sort-${where}`} value={sort} onChange={e => set('sort', e.target.value === (q ? 'relevance' : 'best') ? null : e.target.value)} className={inputClass}>
          {SORTS.filter(s => q || s.value !== 'relevance').map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        {sort === 'relevance' && <p className="mt-2 text-xs text-muted-foreground">Name matches first, then brand, then ingredients; among equal matches, the better grade.</p>}
        {sort === 'for_you' && <p className="mt-2 text-xs text-muted-foreground">{hasTaste(taste) ? 'Best grade first, nudged by what you save, log, open or skip, with similar snacks spread out.' : 'Save, log or open a few snacks and this order will learn from them. Until then it is the same as Best grade.'}</p>}
      </div>
      <div className="rounded-tile bg-sand p-3">
        <Toggle checked={mine} onChange={v => set('mine', v ? null : '0')} label="Match my diet and avoid list"
          hint={[...p.dietaryPreferences, ...avoidList(p).map(a => `no ${a}`)].join(', ') || 'Nothing set yet: add it in Settings'} />
      </div>
    </div>
  );
  const heading = meta.collection?.title ?? (category ? categoryLabel(category) : '');

  return (
    <div>
      <PageHeader title="Discover" subtitle="Browse packaged snacks from Open Food Facts and homemade recipes from USDA MyPlate Kitchen." />
      <form role="search" onSubmit={e => { e.preventDefault(); set('q', text.trim() || null); }} className="flex gap-2">
        <label htmlFor="discover-q" className="sr-only">Search snacks</label>
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface px-4 shadow-lift">
          <SearchIcon className="h-5 w-5 text-muted-foreground" />
          <input id="discover-q" value={text} onChange={e => setText(e.target.value)} placeholder='Name, brand or ingredient, e.g. "crisps without palm oil"' className="min-w-0 flex-1 bg-transparent py-3 focus:outline-none" />
          {text && <IconButton label="Clear search" onClick={() => { setText(''); set('q', null); }} className="h-8 w-8"><XIcon className="h-4 w-4" /></IconButton>}
        </div>
        <Button type="submit">Search</Button>
      </form>

      <details className="group mt-4 md:hidden">
        <summary className="press inline-flex cursor-pointer list-none items-center gap-2 rounded-full bg-sand px-4 py-2 text-sm font-semibold"><SlidersIcon className="h-4 w-4" />Filters, collections and sort</summary>
        <div className="mt-4">{filterPanel('panel')}</div>
      </details>

      <div className="mt-6 grid gap-8 md:grid-cols-[15rem_1fr]">
        <aside className="hidden md:block" aria-label="Filters"><Card className="sticky top-24 p-5">{filterPanel('side')}</Card></aside>
        <div>
          {offline ? <OfflineState online={online} onOpen={s => open(s)} onRetry={online ? () => setTick(t => t + 1) : undefined} what="Search and browsing need a connection." /> : <>
          {meta.collection && (
            <div className="mb-4 rounded-tile bg-primary-soft p-4 text-sm">
              <p className="font-display text-lg font-semibold">{meta.collection.title}</p>
              <p className="mt-1"><span className="font-semibold">The rule: </span>{meta.collection.rule}</p>
            </div>
          )}
          <SearchNote notes={meta.search} />
          <p className="mb-3 text-sm text-muted-foreground" aria-live="polite">
            {state.error ? '' : state.loading && !items.length ? 'Searching…' : `${total.toLocaleString()} ${total === 1 ? 'snack' : 'snacks'}${q ? ` for "${q}"` : ''}${heading ? ` in ${heading}` : ''}`}
          </p>
          {state.error && <ErrorState message={state.error} onRetry={() => setTick(t => t + 1)} />}
          {!state.error && !state.loading && items.length === 0 && (
            <EmptyState icon={<SearchIcon />} title="No snacks found" body={mine ? 'Try fewer words, another category, or switch off "Match my diet and avoid list".' : 'Try fewer words or another category.'} />
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
            {items.map(s => <SnackTile key={snackKey(s)} snack={s} onOpen={() => open(s)} note={sort === 'widely_sold' && s.listings ? `${s.listings} barcodes · ${Math.round(s.nutrition?.calories ?? 0)} kcal` : undefined} />)}
            {state.loading && Array.from({ length: items.length ? 4 : 8 }, (_, i) => <TileSkeleton key={`s${i}`} />)}
          </div>
          {!state.loading && items.length < total && (
            <div className="mt-6 flex justify-center"><Button variant="secondary" onClick={() => load(items.length)}>Show {Math.min(PAGE, total - items.length)} more</Button></div>
          )}
          </>}
        </div>
      </div>
    </div>
  );
};

// =================================================================================
// IDEAS (generator)
// =================================================================================

const CRAVINGS = ['Something sweet', 'Salty', 'Crunchy', 'Chocolate', 'Fruity', 'Creamy'];
const ACTIVITIES = ['After the gym', 'Study session', 'Movie night', 'Long walk'];

export const IdeasPage = () => {
  const { profile, recordHistory, taste } = useUser();
  const notForMe = useDismiss();
  const open = useOpenSnack();
  const [craving, setCraving] = useState('');
  const [activity, setActivity] = useState('');
  const [mood, setMood] = useState<Mood | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ items: GeneratedSnack[]; rules: string[] } | null>(null);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await generateSnackSuggestions(profile!, craving, activity, mood, taste);
      setResult(r);
      recordHistory({ source: 'Ideas', label: [craving, activity, mood && `feeling ${mood.toLowerCase()}`].filter(Boolean).join(', ') || 'Any snack', items: r.items, rules: r.rules, mood: mood || undefined });
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="Snack ideas" subtitle="Tell us what you fancy. Every idea fits your diet and skips what you avoid." />
      <form onSubmit={submit}>
        <Card className="space-y-6 p-5 md:p-6">
          <Field label="What are you craving?" htmlFor="craving">
            <input id="craving" value={craving} onChange={e => setCraving(e.target.value)} placeholder="For example: something crunchy" className={inputClass} />
            <div className="mt-2 flex flex-wrap gap-2">{CRAVINGS.map(c => <Chip key={c} selected={craving.toLowerCase() === c.toLowerCase()} onClick={() => setCraving(craving === c ? '' : c)}>{c}</Chip>)}</div>
          </Field>
          <Field label="What are you up to?" htmlFor="activity">
            <input id="activity" value={activity} onChange={e => setActivity(e.target.value)} placeholder="For example: after a run" className={inputClass} />
            <div className="mt-2 flex flex-wrap gap-2">{ACTIVITIES.map(a => <Chip key={a} selected={activity === a} onClick={() => setActivity(activity === a ? '' : a)}>{a}</Chip>)}</div>
          </Field>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">How are you feeling?</legend>
            <div className="flex flex-wrap gap-2">{MOODS.map(m => <Chip key={m} selected={mood === m} onClick={() => setMood(mood === m ? '' : m)}>{m}</Chip>)}</div>
          </fieldset>
          <Button type="submit" size="lg" className="w-full" loading={busy}><SparklesIcon className="h-5 w-5" />Show me ideas</Button>
        </Card>
      </form>
      {error && <div className="mt-4"><ErrorState message={error} onRetry={() => submit()} /></div>}
      {busy && !result && <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <TileSkeleton key={i} />)}</div>}
      {result && (
        <section className="mt-8" aria-live="polite">
          <h2 className="text-xl font-semibold">{result.items.length} ideas for you</h2>
          {result.items.length ? (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{result.items.map(s => <SnackTile key={snackKey(s)} snack={s} onOpen={() => open(s, { mood: mood || undefined })} note={s.pantryUses ? `Uses your ${s.pantryUses.join(', ')}` : undefined}
              onDismiss={() => { notForMe(s); setResult(r => r && { ...r, items: r.items.filter(x => snackKey(x) !== snackKey(s)) }); }} />)}</div>
          ) : <EmptyState title="No ideas fit" body="Nothing matches all your choices. Try another craving, or loosen your diet in Settings." />}
          <RulesNote rules={result.rules} />
        </section>
      )}
    </div>
  );
};

const RulesNote: React.FC<{ rules: string[] }> = ({ rules }) => rules.length ? (
  <details className="mt-5 rounded-tile bg-sand p-4 text-sm">
    <summary className="cursor-pointer font-semibold">How we picked these</summary>
    <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
      {rules.map(r => <li key={r}>{r}</li>)}
      <li>Ranked 70% by health grade and 30% by your goals, craving, activity, mood and time of day. What you save, log, open or skip can move a snack a little, never past a better grade.</li>
    </ul>
  </details>
) : null;

// =================================================================================
// SNACK DETAIL
// =================================================================================

/** Healthier swaps, each with its reason in the catalogue's own numbers ("Grade B vs D. Per 100 g: 40% less sugar"). */
const SwapList: React.FC<{ swaps: Swap[]; from: string; onOpen: (s: GeneratedSnack) => void }> = ({ swaps, from, onOpen }) => (
  <Card className="divide-y divide-line/60 p-2">
    {swaps.map(({ snack, why }) => (
      <div key={snackKey(snack)} className="relative flex gap-3 rounded-tile p-2 hover:bg-sand/60">
        <div className="h-16 w-16 shrink-0 overflow-hidden rounded-tile"><SnackPhoto snack={snack} small className={snack.kind === 'product' ? '!p-1' : ''} /></div>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={() => onOpen(snack)} className="line-clamp-2 text-left font-semibold after:absolute after:inset-0 after:content-['']">{snack.name}</button>
          <p className="text-sm font-medium text-primary">{why.text}</p>
          {why.facts.length > 0 && <p className="tabular text-xs text-muted-foreground">Per 100 g: {why.facts.map(f => `${f.label[0].toUpperCase()}${f.label.slice(1)} ${amount(f.swap, f.unit)} ${f.unit} vs ${amount(f.this, f.unit)} ${f.unit}`).join(' · ')}</p>}
          {why.missing.length > 0 && <p className="text-xs text-muted-foreground">{why.missing.map(m => `${m.label[0].toUpperCase()}${m.label.slice(1)} not listed for ${m.on === 'this' ? from : m.on === 'swap' ? 'this swap' : 'either'}`).join(' · ')}, so it isn't compared.</p>}
        </div>
        <GradeBadge grade={snack.grade} className="h-7 w-7 text-sm" />
      </div>
    ))}
  </Card>
);

export const SnackDetailPage = () => {
  const { snackId } = useParams<{ snackId: string }>();
  const location = useLocation();
  const navState = location.state as { snack?: GeneratedSnack | SnackDetails; mood?: Mood } | null;
  const stateSnack = navState?.snack;
  const { profile, logSnack, recordView, saved, viewed, loggedSnacks, history } = useUser();
  const navigate = useNavigate();
  const open = useOpenSnack();
  const toast = useToast();
  const online = useOnline();
  const [logging, setLogging] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (logging) { logRef.current?.scrollIntoView({ block: 'nearest' }); logRef.current?.focus({ preventScroll: true }); } }, [logging]);
  const [mood, setMood] = useState<Mood>('Neutral');
  const [satisfaction, setSatisfaction] = useState(3);
  const p = profile!;
  const key = JSON.stringify([p.dietaryPreferences, p.allergies, p.exclusions]);

  const load = useLoad<SnackDetails & { offlineCopy?: boolean }>(async () => {
    const bare = (s: GeneratedSnack | SnackDetails) => ({ ingredients: [], instructions: [], alternatives: [], variations: [], allergyConflicts: [], ...s } as SnackDetails);
    if (stateSnack && !stateSnack.code && !stateSnack.snackId) return bare(stateSnack);
    try {
      return await getSnackDetails(snackId!, p);
    } catch (e) {
      // Offline and not in the service worker's cache: what this device kept about the snack, clearly marked.
      const local = isOffline(e) ? findLocalSnack(snackId!, offlineSnacks(saved, viewed, loggedSnacks, history, 500)) : undefined;
      if (local) return { ...bare(local), offlineCopy: true };
      throw e;
    }
  }, [snackId, key, online]);
  useEffect(() => { if (load.data && !load.data.offlineCopy) recordView(load.data); }, [load.data, recordView]);

  if (load.loading && !load.data) return (
    <div aria-busy="true">
      <div className="skeleton aspect-[16/10] w-full !rounded-card md:aspect-[21/9]" />
      <div className="mt-6 space-y-3"><div className="skeleton h-8 w-2/3" /><div className="skeleton h-4 w-1/3" /><div className="skeleton h-32 w-full" /></div>
    </div>
  );
  if (load.error) return (
    <div><PageHeader title="Snack" back />
      {load.offline ? <EmptyState icon={<InfoIcon />} title={online ? "We can't reach the snack service" : "You're offline"} body="This snack isn't saved on this device yet. Snacks you open, save or log stay viewable offline." action={<Button variant="secondary" onClick={load.retry}>Try again</Button>} />
        : <ErrorState message={load.error} onRetry={load.retry} />}
    </div>
  );
  const d = load.data!;
  const n = d.nutrition;
  const why = whyThisPick(d, p, navState?.mood);
  const related = d.classification === 'Healthy' ? d.variationItems : d.alternativeItems;
  const macros = n ? [{ k: 'Protein', v: n.protein, c: 'bg-primary' }, { k: 'Carbs', v: n.carbs, c: 'bg-accent' }, { k: 'Fat', v: n.fat, c: 'bg-grade-c' }] : [];
  const macroTotal = macros.reduce((a, m) => a + m.v, 0) || 1;
  const allergyHits = d.allergyConflicts.filter(w => p.allergies.some(a => a.toLowerCase().replace(/s$/, '').includes(w) || w.includes(a.toLowerCase().replace(/s$/, ''))));
  const cmp = compareInput(d);

  const confirmLog = () => {
    const { offlineCopy: _, ...snack } = d;
    logSnack(snack, mood, satisfaction);
    setLogging(false);
    toast(`Logged ${d.name}`);
  };

  return (
    <article className="pb-28 md:pb-8">
      <div className="relative overflow-hidden rounded-card bg-sand shadow-lift">
        <div className="aspect-[16/11] md:aspect-[21/9]"><SnackPhoto snack={d} eager /></div>
        <IconButton label="Go back" onClick={() => navigate(-1)} className="absolute left-3 top-3 bg-surface/90 shadow-lift backdrop-blur"><ChevronLeftIcon /></IconButton>
        <SaveButton snack={d} className="absolute right-3 top-3" />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="min-w-0 space-y-6">
          <header>
            <p className="text-sm font-medium text-muted-foreground">{kindLabel(d)}{d.brand ? ` · ${d.brand}` : ''}</p>
            <h1 className="mt-1 text-[2rem] font-bold leading-tight md:text-[2.6rem]">{d.name}</h1>
            {d.description && <p className="mt-2 max-w-prose text-muted-foreground">{d.description}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <GradeScale grade={d.grade} size="lg" />
              <div className="max-w-xs space-y-2">
                <SourceTag what="Grade" source="model" />
                <p className="text-sm text-muted-foreground">{d.reason || 'Health grade from its nutrition per 100 g.'}{d.officialGrade && d.officialGrade !== d.grade ? ` The pack shows Nutri-Score ${d.officialGrade} (Open Food Facts).` : ''}</p>
              </div>
            </div>
          </header>

          {d.offlineCopy && <Notice>{online ? "We can't reach the snack service" : "You're offline"}: showing what this device saved about this snack. Ingredients, nutrition details and swaps need a connection.</Notice>}
          {d.match && !d.match.exact && <Notice>Closest match for "{d.match.query}": <strong>{d.match.name}</strong>. Not it? Try a simpler name.</Notice>}
          {d.allergyConflicts.length > 0 && (
            <Notice tone="warn"><strong>{allergyHits.length ? 'Allergy alert' : 'Contains something you avoid'}:</strong> its label or ingredients mention {d.allergyConflicts.join(', ')}.</Notice>
          )}

          {why.length > 0 && (
            <Card className="p-5">
              <h2 className="text-lg font-semibold">Why this snack</h2>
              <ul className="mt-3 space-y-2.5">
                {why.map(r => (
                  <li key={r.text} className="flex gap-3 text-[0.95rem]">
                    {r.tone === 'good' ? <CheckCircle2Icon className="mt-0.5 h-5 w-5 shrink-0 text-ok" /> : r.tone === 'warn' ? <AlertTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-danger" /> : <InfoIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
                    <span>{r.text}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">High and low use the UK traffic-light levels per 100 g. The grade comes from a model trained on Open Food Facts Nutri-Scores.</p>
            </Card>
          )}

          {d.ingredients.length > 0 && (
            <section>
              <h2 className="mb-3 text-xl font-semibold">Ingredients</h2>
              {d.kind === 'recipe' || d.kind === 'pairing' ? (
                <ul className="grid gap-2 sm:grid-cols-2">{d.ingredients.map((x, i) => <li key={i} className="rounded-tile bg-sand px-4 py-3 text-sm">{x}</li>)}</ul>
              ) : <p className="text-[0.95rem] leading-relaxed text-muted-foreground">{d.ingredients.join(', ')}</p>}
              {d.ingredientsIncomplete && <ErrorText className="mt-2">This ingredient list may be incomplete. Check the pack.</ErrorText>}
            </section>
          )}
          {d.ingredients.length === 0 && d.kind === 'product' && !d.offlineCopy && <Notice>No ingredient list in Open Food Facts for this product, so allergy checks rely on its name and label.</Notice>}

          {d.instructions.length > 0 && (
            <section>
              <h2 className="mb-3 text-xl font-semibold">Steps</h2>
              <ol className="space-y-3">{d.instructions.map((s, i) => (
                <li key={i} className="flex gap-3"><span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span><span className="pt-0.5">{s}</span></li>
              ))}</ol>
            </section>
          )}
        </div>

        <aside className="space-y-6">
          {n && (
            <Card className="p-5">
              <h2 className="text-lg font-semibold">Nutrition per 100 g</h2>
              <p className="tabular mt-1 font-display text-3xl font-bold">{Math.round(n.calories)} <span className="text-base font-semibold text-muted-foreground">kcal</span></p>
              {d.perServing && <p className="text-sm text-muted-foreground">Per serving{d.servingSize ? ` (${d.servingSize})` : ''}: {Math.round(d.perServing.calories ?? 0)} kcal{d.servings ? `, makes ${d.servings}` : ''}</p>}
              {!d.perServing && d.servingG && <p className="text-sm text-muted-foreground">Pack serving: {fmt(d.servingG)} g = {Math.round(n.calories * d.servingG / 100)} kcal</p>}
              <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-sand" role="img" aria-label={`Protein ${fmt(n.protein)} g, carbs ${fmt(n.carbs)} g, fat ${fmt(n.fat)} g`}>
                {macros.map(m => <span key={m.k} className={m.c} style={{ width: `${(m.v / macroTotal) * 100}%` }} />)}
              </div>
              <dl className="tabular mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                {macros.map(m => <div key={m.k} className="flex justify-between"><dt className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${m.c}`} />{m.k}</dt><dd className="font-semibold">{fmt(m.v)} g</dd></div>)}
                <div className="flex justify-between"><dt className="text-muted-foreground">Sugars</dt><dd>{fmt(n.sugar)} g</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Saturated fat</dt><dd>{fmt(n.saturatedFat)} g</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Fibre</dt><dd>{fmt(n.fiber)} g</dd></div>
                <div className="flex justify-between"><dt className="text-muted-foreground">Salt</dt><dd>{fmt(n.salt)} g</dd></div>
              </dl>
            </Card>
          )}
          {d.diet && (
            <Card className="p-5">
              <h2 className="text-lg font-semibold">Diet and allergens</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {([['vegan', 'Vegan'], ['vegetarian', 'Vegetarian'], ['gluten_free', 'Gluten-free']] as const).map(([k, label]) => (
                  <li key={k} className="flex items-center gap-2">{d.diet![k] ? <CheckCircle2Icon className="h-4 w-4 text-ok" /> : <XIcon className="h-4 w-4 text-muted-foreground" />}{label}{d.diet![k] ? '' : d.kind === 'product' ? ': not on the label' : ': no'}</li>
                ))}
              </ul>
              <p className="mt-3 text-sm">Allergens: <span className="text-muted-foreground">{d.allergensDeclared?.length ? d.allergensDeclared.join(', ') : d.kind === 'product' ? 'not provided for this product' : 'none found in the ingredients'}</span></p>
            </Card>
          )}
          {d.source && <p className="text-xs leading-relaxed text-muted-foreground">Data: {d.source}{d.kind === 'product' ? '. Product data © Open Food Facts contributors (ODbL); photo CC BY-SA.' : ''}</p>}
        </aside>
      </div>

      {d.swaps && d.swaps.length > 0 && (
        <Section title="Healthier swaps">
          <p className="-mt-1 mb-3 text-sm text-muted-foreground">The same kind of snack with a better grade, within your diet and avoid list. Every number is from the product data, per 100 g.</p>
          <SwapList swaps={d.swaps} from={d.name} onOpen={open} />
        </Section>
      )}
      {d.swaps && d.swaps.length === 0 && d.grade !== 'A' && !d.offlineCopy && (d.kind === 'product' || d.kind === 'recipe') && (
        <p className="mt-8 text-sm text-muted-foreground">No better-graded snack of the same kind fits your diet and avoid list{d.kind === 'product' && !d.category ? ', or this product has no category to compare within' : ''}.</p>
      )}

      {related && related.length > 0 && (!d.swaps?.length || d.classification === 'Healthy') && (
        <Section title={d.classification === 'Healthy' ? 'Similar snacks' : 'Healthier alternatives'}>
          <p className="-mt-1 mb-3 text-sm text-muted-foreground">{d.classification === 'Healthy' ? 'The same kind of snack with the same or a better grade.' : 'The same kind of snack with a better grade.'}</p>
          <Rail label="Related snacks">{related.map(s => <RailItem key={snackKey(s)}><SnackTile snack={s} onOpen={() => open(s)} /></RailItem>)}</Rail>
        </Section>
      )}

      {logging && (
        <Card className="mt-6 animate-rise scroll-mb-40 p-5" aria-label="Log this snack" tabIndex={-1}
          ref={logRef}>
          <h2 className="text-lg font-semibold">Log {d.name}</h2>
          <fieldset className="mt-3"><legend className="mb-2 text-sm font-semibold">How do you feel?</legend>
            <div className="flex flex-wrap gap-2">{MOODS.map(m => <Chip key={m} selected={mood === m} onClick={() => setMood(m)}>{m}</Chip>)}</div></fieldset>
          <fieldset className="mt-4"><legend className="mb-2 text-sm font-semibold">How much did you enjoy it?</legend>
            <Segmented<string> label="Enjoyment from 1 to 5" value={String(satisfaction)} onChange={v => setSatisfaction(Number(v))} options={[1, 2, 3, 4, 5].map(i => ({ value: String(i), label: String(i) }))} /></fieldset>
          <div className="mt-5 flex gap-3"><Button variant="secondary" onClick={() => setLogging(false)}>Cancel</Button><Button onClick={confirmLog}>Log snack</Button></div>
        </Card>
      )}

      <div className="fixed inset-x-0 bottom-[4.75rem] z-30 border-t border-line bg-background/95 px-4 py-3 backdrop-blur md:static md:mt-8 md:border-0 md:bg-transparent md:p-0">
        <div className="mx-auto flex max-w-3xl gap-3 md:mx-0">
          <Button className="flex-1 md:flex-none" onClick={() => setLogging(true)} disabled={logging}><PlusIcon className="h-5 w-5" />Log this snack</Button>
          {cmp && <Button variant="secondary" className="flex-1 md:flex-none" onClick={() => navigate('/compare', { state: { add: d } })}><ScaleIcon className="h-5 w-5" />Compare</Button>}
        </div>
      </div>
    </article>
  );
};

// =================================================================================
// SAVED, HISTORY, LOG
// =================================================================================

export const SavedPage = () => {
  const { saved } = useUser();
  const open = useOpenSnack();
  const navigate = useNavigate();
  return (
    <div>
      <PageHeader title="Saved snacks" subtitle={saved.length ? `${saved.length} saved, newest first.` : undefined} />
      {saved.length ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">{saved.map(x => <SnackTile key={snackKey(x.snack)} snack={x.snack} onOpen={() => open(x.snack)} />)}</div>
      ) : <EmptyState icon={<HeartIcon />} title="Nothing saved yet" body="Tap the heart on any snack to keep it here." action={<Button onClick={() => navigate('/discover')}>Discover snacks</Button>} />}
    </div>
  );
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const HistoryPage = () => {
  const { history: onDevice, clearHistory, session } = useUser();
  const open = useOpenSnack();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);
  // Signed in: the account's history from the server (every device). Guest, or the server out of reach: this device's.
  const account = !!session && session.id !== GUEST;
  const [saved, setSaved] = useState<HistoryEntry[] | null>(null);
  const [where, setWhere] = useState<'account' | 'device'>(account ? 'account' : 'device');
  useEffect(() => {
    if (!account) return;
    let live = true;
    loadHistory().then(h => { if (live) { setSaved(h); setWhere('account'); } }, () => { if (live) setWhere('device'); });
    return () => { live = false; };
  }, [account]);
  const history = where === 'account' && saved ? saved : onDevice;
  if (account && where === 'account' && !saved) return <Loading />;
  return (
    <div>
      <PageHeader title="Suggestion history" subtitle="Every set of ideas you were shown, so you can find one again."
        action={history.length ? <Button variant={confirm ? 'danger' : 'ghost'} size="sm" onClick={() => (confirm ? (clearHistory(), setSaved([]), setConfirm(false)) : setConfirm(true))}>{confirm ? 'Tap again to clear' : 'Clear'}</Button> : undefined} />
      <p className="-mt-3 mb-5 text-sm text-muted-foreground">
        {where === 'account' ? 'Saved to your account.' : account ? "Can't reach your account, so this is what this device kept." : <>Kept in this browser only. <Link to="/login?next=%2Fhistory" className="font-semibold text-primary underline">Log in</Link> to keep it with your account.</>}
      </p>
      {history.length ? (
        <ol className="space-y-4">
          {history.map(h => (
            <li key={h.id}><Card className="p-4">
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-foreground">{h.source}</span>{when(h.at)}</p>
              <h2 className="mt-1 font-semibold">{h.label}</h2>
              <div className="mt-2 divide-y divide-line/60">{h.items.map(s => <SnackRow key={snackKey(s)} snack={s} onOpen={() => open(s, { mood: h.mood })} />)}</div>
            </Card></li>
          ))}
        </ol>
      ) : <EmptyState icon={<HistoryIcon />} title="No suggestions yet" body="Ideas, journal picks, scans and pantry ideas will show up here." action={<Button onClick={() => navigate('/ideas')}>Get snack ideas</Button>} />}
    </div>
  );
};

export const LogPage = () => {
  const { loggedSnacks, removeLog, profile, markLogsSynced } = useUser();
  const open = useOpenSnack();
  const navigate = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const p = profile!;
  const pending = pendingOffline(loggedSnacks);
  const candidates = swapCandidates(loggedSnacks);
  // Swap ideas are the only part of the log that needs the server. They load when online; entries logged offline
  // then lose their "offline" mark. The entries themselves never leave this device.
  const swaps = useLoad(async () => {
    if (!online || !candidates.length) return [];
    const out = await Promise.all(candidates.map(l => getSwaps((l.snack.code ?? l.snack.snackId)!, p).then(r => ({ log: l, swap: r.swaps[0] }))));
    return out.filter(x => x.swap);
  }, [online, candidates.map(l => l.id).join(), JSON.stringify([p.dietaryPreferences, p.allergies, p.exclusions])]);
  useEffect(() => {
    if (online && swaps.data && pending.length) markLogsSynced(pending.map(l => l.id));
  }, [online, swaps.data, pending.length, markLogsSynced]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
      <PageHeader title="Snack log" subtitle="What you ate, when, and how you felt." action={<Link to="/stats" className="press inline-flex h-10 items-center gap-2 rounded-full bg-sand px-4 text-sm font-semibold"><BarChartIcon className="h-4 w-4" />Stats</Link>} />
      {pending.length > 0 && (
        <Notice className="mb-4"><strong>{pending.length} {pending.length === 1 ? 'snack' : 'snacks'} logged while offline.</strong> {pending.length === 1 ? "It's" : "They're"} saved on this device like the rest of your log, so there is nothing to upload. Swap ideas for {pending.length === 1 ? 'it' : 'them'} load when you're back online.</Notice>
      )}
      {candidates.length > 0 && (
        <section className="mb-6" aria-labelledby="log-swaps">
          <h2 id="log-swaps" className="mb-2 text-lg font-semibold">Swap ideas</h2>
          {!online ? <p className="text-sm text-muted-foreground">Swap ideas need a connection. Your log works as usual.</p>
            : swaps.loading && !swaps.data ? <div className="skeleton h-20 w-full" />
            : swaps.offline ? <p className="text-sm text-muted-foreground">We can't reach the snack service, so swap ideas aren't available right now.</p>
            : swaps.error ? <ErrorState message={swaps.error} onRetry={swaps.retry} />
            : swaps.data?.length ? (
              <Card className="divide-y divide-line/60 p-2">
                {swaps.data.map(({ log, swap }) => (
                  <div key={log.id} className="p-2">
                    <p className="text-sm">You logged <strong>{log.snack.name}</strong> (grade {log.snack.grade}). A swap could be:</p>
                    <SwapList swaps={[swap]} from={log.snack.name} onOpen={open} />
                  </div>
                ))}
              </Card>
            ) : <p className="text-sm text-muted-foreground">No better-graded swap of the same kind fits your diet and avoid list for your recent snacks.</p>}
        </section>
      )}
      {loggedSnacks.length ? (
        <Card className="divide-y divide-line/60 p-2">
          {loggedSnacks.map(l => (
            <SnackRow key={l.id} snack={l.snack} onOpen={() => open(l.snack)} meta={`${when(l.timestamp)} · ${l.mood} · ${snackCalories(l.snack)} kcal`}
              trailing={<IconButton label={`Delete ${l.snack.name} from the log`} onClick={() => { removeLog(l.id); toast('Removed from the log', 'info'); }}><Trash2Icon className="h-4 w-4" /></IconButton>} />
          ))}
        </Card>
      ) : <EmptyState icon={<BookOpenIcon />} title="Nothing logged yet" body="Open any snack and tap Log this snack." action={<Button onClick={() => navigate('/discover')}>Find a snack</Button>} />}
    </div>
  );
};

// =================================================================================
// SCAN
// =================================================================================

const CameraView: React.FC<{ onCapture: (file: File) => void; onClose: () => void; onError: (m: string) => void }> = ({ onCapture, onClose, onError }) => {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
        if (video.current) video.current.srcObject = stream;
      } catch {
        onError("We couldn't open a camera. Allow camera access in the browser, or upload a photo instead.");
        onClose();
      }
    })();
    return () => stream?.getTracks().forEach(t => t.stop());
  }, [onClose, onError]);
  const capture = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight });
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob(b => b && onCapture(new File([b], 'capture.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.9);
  };
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black" role="dialog" aria-modal="true" aria-label="Camera">
      <video ref={video} autoPlay playsInline muted className="h-full w-full flex-1 object-cover" />
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-6 bg-gradient-to-t from-black/70 p-8">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <button type="button" aria-label="Take photo" onClick={capture} className="press h-16 w-16 rounded-full border-4 border-white bg-accent" />
      </div>
    </div>
  );
};

export const ScanPage = () => {
  const { profile, recordHistory, saved, viewed, loggedSnacks, history } = useUser();
  const navigate = useNavigate();
  const open = useOpenSnack();
  const [image, setImage] = useState<{ src: string; file: File } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState('');
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (result || error) resultRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [result, error]);
  const [camera, setCamera] = useState(false);
  const [barcode, setBarcode] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const closeCamera = useCallback(() => setCamera(false), []);

  const pick = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('That file is not a photo. Choose a JPG or PNG.'); return; }
    if (image) URL.revokeObjectURL(image.src);
    setImage({ src: URL.createObjectURL(file), file });
    setResult(null); setError('');
  };
  const online = useOnline();
  const noConnection = "Scanning a photo needs a connection: the barcode reader and photo recogniser run on Smart Snack's server. You can still type the barcode of a snack you opened recently.";
  const analyse = async () => {
    if (!image) return;
    setBusy(true); setError(''); setResult(null);
    if (!online) { setError(noConnection); setBusy(false); return; }
    try {
      const r = await classifySnackFromImage(image.file, profile!);
      setResult(r);
      const items = r.snack ? [r.snack] : (r.photo?.guesses.map(g => g.snack).filter(Boolean) as GeneratedSnack[]);
      if (items.length) recordHistory({ source: 'Scan', label: r.fromBarcode ? 'Barcode scan' : r.snack ? 'Photo scan' : 'Photo scan: best guesses', items });
    } catch (e) { setError(isOffline(e) ? noConnection : errorText(e)); } finally { setBusy(false); }
  };
  // Offline, a barcode opens only a snack this device kept (its page in the cache, or saved, opened or logged).
  const lookUp = async (b: string) => {
    if (online) return navigate(`/snack/${b}`);
    const local = findLocalSnack(b, offlineSnacks(saved, viewed, loggedSnacks, history, 500));
    if (local?.code === b || await hasCachedSnackPage(b)) return navigate(`/snack/${b}`);
    setError(`Barcode ${b} isn't saved on this device. Looking up a new barcode needs a connection.`);
  };

  return (
    <div>
      <PageHeader title="Scan a snack" subtitle="Photograph a barcode for packaged food, or the snack itself. Photos are sent to Smart Snack's server to be read, and aren't kept." />
      {camera && <CameraView onCapture={f => { setCamera(false); pick(f); }} onClose={closeCamera} onError={setError} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <div onDragEnter={e => { e.preventDefault(); setDragging(true); }} onDragLeave={e => { e.preventDefault(); setDragging(false); }}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); setDragging(false); pick(e.dataTransfer.files[0]); }}
            className={`grid min-h-[16rem] place-items-center overflow-hidden rounded-card border-2 border-dashed p-4 transition-colors ${dragging ? 'border-primary bg-primary-soft' : 'border-line bg-surface'}`}>
            {image ? <img src={image.src} alt="Your photo" className="max-h-72 rounded-tile object-contain" /> : (
              <div className="text-center text-muted-foreground">
                <span className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-accent text-accent-foreground"><ScanIcon className="h-7 w-7" /></span>
                <p className="font-semibold text-foreground">Drop a photo here</p>
                <p className="text-sm">or use the buttons below</p>
              </div>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Button variant="secondary" onClick={() => fileRef.current?.click()}>Upload a photo</Button>
            <Button variant="secondary" onClick={() => setCamera(true)}><CameraIcon className="h-5 w-5" />Use camera</Button>
          </div>
          {image && <div className="mt-3 flex gap-3"><Button className="flex-1" loading={busy} onClick={analyse}>Check this snack</Button><Button variant="ghost" onClick={() => { URL.revokeObjectURL(image.src); setImage(null); setResult(null); }}>Clear</Button></div>}
          <form className="mt-6" onSubmit={e => { e.preventDefault(); const b = barcode.trim(); if (/^\d{4,14}$/.test(b)) { setError(''); lookUp(b); } else setError('A barcode is 4 to 14 digits. Check the number and try again.'); }}>
            <Field label="Or type the barcode" htmlFor="barcode" hint="The numbers under the bars, for example 3017620422003">
              <div className="flex gap-2"><input id="barcode" inputMode="numeric" autoComplete="off" value={barcode} onChange={e => setBarcode(e.target.value)} className={inputClass} /><Button type="submit" variant="secondary">Look up</Button></div>
            </Field>
          </form>
        </div>
        <div aria-live="polite" ref={resultRef} className="scroll-mb-28">
          {error && <ErrorState message={error} onRetry={error === WAKING_MESSAGE ? analyse : undefined} />}
          {busy && <Card className="p-6"><Loading label="Reading the photo (the first photo takes a few seconds)" /></Card>}
          {result?.snack && (
            <div className="animate-rise">
              <h2 className="mb-3 text-xl font-semibold">{result.fromBarcode ? 'Found it' : `Looks like ${result.snack.name.toLowerCase()}`}</h2>
              <div className="max-w-xs"><SnackTile snack={result.snack} onOpen={() => open(result.snack!)} /></div>
              {result.photo && <p className="mt-3 text-sm text-muted-foreground">Recognised from the photo. Nutrition is for a typical {result.snack.name.toLowerCase()}, per 100 g, not the portion in your photo.</p>}
            </div>
          )}
          {result && !result.snack && result.photo && (result.photo.isFood ? (
            <div className="animate-rise">
              <h2 className="text-xl font-semibold">We're not sure what this is</h2>
              <p className="mb-3 text-muted-foreground">Our best guesses. Tap the right one, or try a closer photo.</p>
              <Card className="divide-y divide-line/60 p-2">{result.photo.guesses.filter(g => g.snack).map(g => (
                <SnackRow key={g.label} snack={g.snack!} onOpen={() => open(g.snack!)} meta={`${Math.round(g.probability * 100)}% likely`} />
              ))}</Card>
            </div>
          ) : <ErrorState message="We couldn't spot a snack in this photo. Try a closer shot of the food or its barcode." />)}
          {!online && !error && <Notice className="mb-3">You're offline. Photo scans need a connection; a typed barcode opens snacks you viewed recently.</Notice>}
          {!result && !busy && !error && <Notice>Packaged snack? A sharp photo of the barcode gives the exact product. Without one, we name the snack from 191 common snacks and show a typical version's nutrition.</Notice>}
        </div>
      </div>
    </div>
  );
};

// =================================================================================
// PANTRY, JOURNAL
// =================================================================================

export const PantryPage = () => {
  const { profile, updatePantry, recordHistory } = useUser();
  const open = useOpenSnack();
  const [item, setItem] = useState('');
  const [results, setResults] = useState<SnackDetails[] | null>(null);
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const items = profile?.pantryItems ?? [];

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const v = item.trim();
    if (items.length >= 30) { setError('Your pantry holds up to 30 items. Remove one to add another.'); return; } // the server's limit
    setError('');
    if (v && !items.some(x => x.toLowerCase() === v.toLowerCase())) updatePantry([...items, v]);
    setItem('');
  };
  const go = async () => {
    setBusy(true); setError('');
    try {
      const r = await generatePantrySnacks(items, profile!);
      setResults(r.snacks); setUnmatched(r.unmatched);
      if (r.snacks.length) recordHistory({ source: 'Pantry', label: `From ${items.join(', ')}`, items: r.snacks });
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="My pantry" subtitle="List what you have. We find USDA MyPlate recipes it covers, then simple pairings." />
      <Card className="p-5">
        <form onSubmit={add} className="flex gap-2">
          <label htmlFor="pantry-item" className="sr-only">Add a pantry item</label>
          <input id="pantry-item" value={item} onChange={e => setItem(e.target.value)} placeholder="For example: banana, oats, yogurt" maxLength={60} className={inputClass} />
          <Button type="submit" aria-label="Add item"><PlusIcon className="h-5 w-5" /></Button>
        </form>
        <div className="mt-4 flex flex-wrap gap-2">
          {items.length ? items.map(x => (
            <span key={x} className="inline-flex items-center gap-1 rounded-full bg-sand py-1 pl-3 pr-1 text-sm">{x}
              <button type="button" aria-label={`Remove ${x}`} onClick={() => updatePantry(items.filter(i => i !== x))} className="grid h-7 w-7 place-items-center rounded-full hover:bg-line"><XIcon className="h-4 w-4" /></button></span>
          )) : <p className="text-sm text-muted-foreground">Your pantry is empty. Add a few everyday foods.</p>}
        </div>
        <Button className="mt-5 w-full" size="lg" disabled={!items.length} loading={busy} onClick={go}>Find snacks I can make</Button>
      </Card>
      {error && <div className="mt-4"><ErrorState message={error} onRetry={go} /></div>}
      {results && (
        <section className="mt-8">
          <h2 className="text-xl font-semibold">Ideas from your pantry</h2>
          {results.length ? <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{results.map(s => <SnackTile key={snackKey(s)} snack={s} onOpen={() => open(s)} note={s.kind === 'pairing' ? 'Equal parts, per 100 g' : undefined} />)}</div>
            : <EmptyState title="No ideas from these items" body="Try everyday foods like almonds, banana or yogurt, and check what you avoid in Settings." />}
          <p className="mt-3 text-xs text-muted-foreground">Recipes assume salt, oil, water and spices.{unmatched.length ? ` We didn't recognise: ${unmatched.join(', ')}.` : ''}</p>
        </section>
      )}
    </div>
  );
};

export const JournalPage = () => {
  const { profile, addJournalEntry, journalEntries, recordHistory } = useUser();
  const open = useOpenSnack();
  const [text, setText] = useState('');
  // Voice: recording, then Whisper tiny in the browser (lib/voice.ts). `voice` is what the microphone is doing.
  const [voice, setVoice] = useState<'idle' | 'recording' | 'working'>('idle');
  const [voiceNote, setVoiceNote] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ mood: Mood; source: 'model' | 'rules'; snack: GeneratedSnack } | null>(null);

  const mic = async () => {
    if (voice === 'recording') { recorder.current?.stop(); return; }
    if (voice !== 'idle') return;
    setError(''); setVoiceNote('');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch {
      setVoiceNote('The microphone is blocked or missing. Allow it for this site, or type instead.'); return;
    }
    // The model downloads while you speak (once; afterwards it is kept for offline use).
    const model = loadTranscriber(pct => setVoiceNote(`Getting the speech model ready, once: ${pct}%`));
    model.catch(() => undefined);
    const chunks: Blob[] = [];
    const r = new MediaRecorder(stream);
    recorder.current = r;
    r.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      setVoice('working');
      try {
        const asr = await model;
        setVoiceNote('Writing down what you said…');
        const out = await asr(await toSamples(new Blob(chunks, { type: r.mimeType })));
        const said = cleanTranscript((Array.isArray(out) ? out[0] : out).text);
        if (said) { setText(t => (t.trim() ? `${t.trim()} ${said}` : said)); setVoiceNote(''); }
        else setVoiceNote("We couldn't hear any words. Try again closer to the microphone, or type instead.");
      } catch {
        setVoiceNote(navigator.onLine
          ? "Voice input couldn't start. Try again, or type instead."
          : 'Voice input needs a connection the first time, to download its speech model. Type instead for now.');
      } finally { setVoice('idle'); }
    };
    r.start(); setVoice('recording');
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (text.trim().length < 3) { setError('Write a few words about how you feel.'); return; }
    setBusy(true); setError('');
    try {
      const r = await analyzeJournalEntry(text, profile!);
      setResult({ mood: r.detectedMood, source: r.moodSource, snack: r.suggestion });
      const now = new Date().toISOString();
      addJournalEntry({ id: now, timestamp: now, text, detectedMood: r.detectedMood, moodSource: r.moodSource, suggestion: r.suggestion, moodProbabilities: r.moodProbabilities });
      recordHistory({ source: 'Journal', label: `Feeling ${r.detectedMood.toLowerCase()}`, items: [r.suggestion], rules: r.rules, mood: r.detectedMood });
      setText('');
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <div>
      <PageHeader title="Mood journal" subtitle="Write how you feel. Keyword rules and a trained text model read the mood, then we suggest one healthy snack for it." />
      <Card className="p-5">
        <form onSubmit={submit}>
          <label htmlFor="journal" className="mb-2 block text-sm font-semibold">How are you feeling today?</label>
          <div className="relative">
            <textarea id="journal" value={text} onChange={e => setText(e.target.value)} rows={4} maxLength={2000} placeholder="Long day at work, a bit tired and stressed…" className={`${inputClass} resize-none pr-14`} />
            {canRecord() ? (
              <IconButton label={voice === 'recording' ? 'Stop recording' : 'Speak instead of typing'} onClick={() => void mic()} disabled={voice === 'working'} aria-pressed={voice === 'recording'} className={`absolute right-2 top-2 ${voice === 'recording' ? 'bg-danger-soft text-danger' : ''}`}>{voice === 'working' ? <Spinner /> : <MicIcon />}</IconButton>
            ) : null}
          </div>
          {(voice === 'recording' || voiceNote) && <p className="mt-2 text-sm text-muted-foreground" role="status">{voice === 'recording' && !voiceNote ? 'Listening… press the microphone again when you are done.' : voiceNote}</p>}
          <Button type="submit" className="mt-4 w-full" loading={busy}>Suggest a snack</Button>
        </form>
      </Card>
      {error && <div className="mt-4"><ErrorState message={error} onRetry={error === WAKING_MESSAGE ? () => submit() : undefined} /></div>}
      {result && (
        <section className="mt-6 animate-rise">
          <h2 className="text-xl font-semibold">You sound {result.mood.toLowerCase()}</h2>
          <div className="mt-2 flex flex-wrap gap-2"><SourceTag what="Mood" source={result.source} /><SourceTag what="Snack grade" source="model" /></div>
          <p className="mb-3 mt-2 text-muted-foreground">{result.snack.reason}</p>
          <div className="max-w-xs"><SnackTile snack={result.snack} onOpen={() => open(result.snack, { mood: result.mood })} /></div>
        </section>
      )}
      {journalEntries.length > 0 && (
        <Section title="Past entries">
          <Card className="divide-y divide-line/60 p-2">
            {journalEntries.slice(0, 8).map(j => (
              <SnackRow key={j.id} snack={j.suggestion} onOpen={() => open(j.suggestion, { mood: j.detectedMood })} meta={`${new Date(j.timestamp).toLocaleDateString()} · ${j.detectedMood} · "${j.text}"`} />
            ))}
          </Card>
        </Section>
      )}
    </div>
  );
};

// =================================================================================
// COMPARE
// =================================================================================

const LABEL_FIELDS: [keyof NutrientInput, string, boolean][] = [
  ['energy_kcal', 'Energy (kcal)', true], ['fat', 'Fat (g)', true], ['saturated_fat', 'Saturated fat (g)', true],
  ['carbohydrates', 'Carbohydrates (g)', true], ['sugars', 'Sugars (g)', true], ['proteins', 'Protein (g)', true],
  ['salt', 'Salt (g)', true], ['fiber', 'Fibre (g, optional)', false], ['fruits_veg_legumes', 'Fruit & veg (%, optional)', false],
];
const ROWS: [string, (s: GeneratedSnack) => React.ReactNode][] = [
  ['Health grade', s => <GradeBadge grade={s.grade} />],
  ['Health score', s => (s.prediction ? `${s.prediction.score}/100` : '–')],
  ['Energy', s => `${Math.round(s.nutrition?.calories ?? 0)} kcal`],
  ['Sugars', s => `${fmt(s.nutrition?.sugar)} g`],
  ['Saturated fat', s => `${fmt(s.nutrition?.saturatedFat)} g`],
  ['Salt', s => `${fmt(s.nutrition?.salt)} g`],
  ['Fibre', s => `${fmt(s.nutrition?.fiber)} g`],
  ['Protein', s => `${fmt(s.nutrition?.protein)} g`],
];

export const ComparePage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const open = useOpenSnack();
  const [name, setName] = useState('My snack');
  const [label, setLabel] = useState<Record<string, string>>({});
  const [labelResult, setLabelResult] = useState<{ snack: GeneratedSnack; nutrients: NutrientInput } | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<GeneratedSnack[] | null>(null);
  const [picked, setPicked] = useState<{ snack: GeneratedSnack; input: CompareInput }[]>([]);
  const [comparison, setComparison] = useState<{ items: GeneratedSnack[]; bestIndex: number } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const add = useCallback((snack: GeneratedSnack, input: CompareInput | null) => {
    if (!input) return;
    setComparison(null);
    setPicked(p => (p.length >= 4 || p.some(x => snackKey(x.snack) === snackKey(snack)) ? p : [...p, { snack, input }]));
  }, []);
  // "Compare" on a snack page sends the snack here.
  useEffect(() => {
    const s = (location.state as { add?: GeneratedSnack } | null)?.add;
    if (s) { add(s, compareInput(s)); navigate('.', { replace: true, state: null }); }
  }, [location.state, add, navigate]);

  const lastRun = useRef<() => void>(undefined);
  const run = async (what: string, fn: () => Promise<void>) => {
    lastRun.current = () => void run(what, fn);
    setBusy(what); setError(''); try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(''); }
  };

  const check = (e: React.FormEvent) => {
    e.preventDefault();
    const n: Record<string, number | null> = {};
    for (const [k, title, required] of LABEL_FIELDS) {
      const raw = (label[k] ?? '').trim();
      if (!raw && !required) { n[k] = null; continue; }
      const v = Number(raw);
      if (!raw || !Number.isFinite(v) || v < 0) { setError(`${title}: enter a number of 0 or more.`); return; }
      n[k] = v;
    }
    const problem = labelProblem(n as NutrientInput);
    if (problem) { setError(problem); return; }
    run('predict', async () => setLabelResult({ snack: await predictLabel(name || 'My snack', n as NutrientInput), nutrients: n as NutrientInput }));
  };

  return (
    <div>
      <PageHeader title="Check and compare" subtitle="Grade a nutrition label you type in, or put up to 4 snacks side by side." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-lg font-semibold">Compare snacks</h2>
          <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (query.trim().length >= 2) run('search', async () => setHits(await searchSnacks(query.trim()))); }}>
            <label htmlFor="cmp-q" className="sr-only">Search snacks to compare</label>
            <input id="cmp-q" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search, for example: oat bar" className={inputClass} />
            <Button type="submit" variant="secondary" loading={busy === 'search'}>Search</Button>
          </form>
          {hits && (
            <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {hits.length === 0 && <li className="text-sm text-muted-foreground">No snacks found. Try another name.</li>}
              {hits.map(h => (
                <li key={h.code} className="flex items-center gap-3 rounded-tile p-2 hover:bg-sand/60">
                  <GradeBadge grade={h.grade} className="h-7 w-7 text-sm" />
                  <span className="min-w-0 flex-1 text-sm"><span className="line-clamp-1 font-medium">{h.name}</span>{h.brand && <span className="line-clamp-1 text-muted-foreground">{h.brand}</span>}</span>
                  <IconButton label={`Add ${h.name} to the comparison`} onClick={() => add(h, compareInput(h))} disabled={picked.length >= 4}><PlusIcon /></IconButton>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-4">
            <p className="text-sm font-semibold">In the comparison ({picked.length}/4)</p>
            {picked.length ? (
              <div className="mt-2 flex flex-wrap gap-2">{picked.map(x => (
                <span key={snackKey(x.snack)} className="inline-flex max-w-full items-center gap-1 rounded-full bg-sand py-1 pl-3 pr-1 text-sm"><span className="truncate">{x.snack.name}</span>
                  <button type="button" aria-label={`Remove ${x.snack.name}`} onClick={() => { setComparison(null); setPicked(picked.filter(p => p !== x)); }} className="grid h-7 w-7 shrink-0 place-items-center rounded-full hover:bg-line"><XIcon className="h-4 w-4" /></button></span>
              ))}</div>
            ) : <p className="mt-1 text-sm text-muted-foreground">Search above, or tap Compare on any snack page.</p>}
            <Button className="mt-4 w-full" disabled={picked.length < 2} loading={busy === 'compare'} onClick={() => run('compare', async () => setComparison(await compareSnacks(picked.map(p => p.input))))}>
              {picked.length < 2 ? 'Add at least 2 snacks' : `Compare ${picked.length} snacks`}
            </Button>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-lg font-semibold">Check a nutrition label</h2>
          <p className="text-sm text-muted-foreground">Copy the per-100 g column from the pack.</p>
          <form onSubmit={check} className="mt-4 space-y-4">
            <Field label="Snack name" htmlFor="label-name"><input id="label-name" value={name} onChange={e => setName(e.target.value)} maxLength={120} className={inputClass} /></Field>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {LABEL_FIELDS.map(([k, title]) => (
                <Field key={k} label={title} htmlFor={`label-${k}`}><input id={`label-${k}`} type="number" inputMode="decimal" step="any" min="0" value={label[k] ?? ''} onChange={e => setLabel({ ...label, [k]: e.target.value })} className={`${inputClass} tabular`} /></Field>
              ))}
            </div>
            <Button type="submit" className="w-full" loading={busy === 'predict'}>Check grade</Button>
          </form>
          {labelResult && (
            <div className="mt-5 animate-rise rounded-tile bg-sand p-4">
              <div className="flex items-center gap-4"><GradeScale grade={labelResult.snack.grade} /><div className="space-y-1.5"><SourceTag what="Grade" source="model" className="!bg-surface" /><p className="text-sm">{labelResult.snack.reason}</p></div></div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="secondary" className="!bg-surface" onClick={() => open(labelResult.snack)}>Details</Button>
                <Button size="sm" onClick={() => add(labelResult.snack, { name: labelResult.snack.name, nutrients: labelResult.nutrients })}>Add to comparison</Button>
              </div>
            </div>
          )}
        </Card>
      </div>

      {error && <div className="mt-4"><ErrorState message={error} onRetry={error === WAKING_MESSAGE ? () => lastRun.current?.() : undefined} /></div>}
      {comparison && (
        <Card className="mt-6 animate-rise overflow-x-auto p-5">
          <table className="tabular w-full min-w-[32rem] text-sm">
            <caption className="mb-3 text-left font-display text-lg font-semibold">Side by side, per 100 g</caption>
            <thead><tr><th scope="col" className="sr-only">Nutrient</th>{comparison.items.map((s, i) => (
              <th key={i} scope="col" className={`p-2 text-left align-bottom ${i === comparison.bestIndex ? 'rounded-t-tile bg-primary-soft' : ''}`}>
                {i === comparison.bestIndex && <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground"><CheckCircle2Icon className="h-3.5 w-3.5" />Healthiest pick</span>}
                <span className="line-clamp-2 block font-semibold">{s.name}</span>
              </th>))}</tr></thead>
            <tbody>{ROWS.map(([title, cell]) => (
              <tr key={title} className="border-t border-line/60"><th scope="row" className="whitespace-nowrap p-2 text-left font-normal text-muted-foreground">{title}</th>
                {comparison.items.map((s, i) => <td key={i} className={`p-2 ${i === comparison.bestIndex ? 'bg-primary-soft' : ''}`}>{cell(s)}</td>)}</tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </div>
  );
};

// =================================================================================
// CHALLENGES, SETTINGS, MORE, 404
// =================================================================================

export const ChallengesPage = () => {
  const { challenges, fetchChallenges, profile, snackCoins } = useUser();
  useEffect(() => { if (profile) fetchChallenges(); }, [profile, fetchChallenges]);
  const active = challenges.filter(c => !c.isCompleted), done = challenges.filter(c => c.isCompleted);
  return (
    <div>
      <PageHeader title="Weekly challenges" subtitle={`New ones every Monday. You have ${snackCoins} SnackCoins.`} />
      {challenges.length === 0 ? <Loading /> : (
        <div className="space-y-3">
          {active.map(c => (
            <Card key={c.id} className="flex items-center gap-4 p-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent-soft"><TrophyIcon className="h-5 w-5 text-foreground" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{c.description}</p>
                <div className="mt-2 flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-sand"><div className="h-full rounded-full bg-accent" style={{ width: `${(c.progress / c.goal) * 100}%` }} /></div><span className="tabular text-xs text-muted-foreground">{c.progress}/{c.goal}</span></div>
              </div>
              <p className="tabular text-center text-sm"><span className="block font-display text-lg font-bold">+{c.reward}</span><span className="text-xs text-muted-foreground">coins</span></p>
            </Card>
          ))}
          {done.map(c => (
            <Card key={c.id} tone="sand" className="flex items-center gap-4 p-4">
              <CheckCircle2Icon className="h-6 w-6 text-ok" /><p className="flex-1"><span className="font-semibold">{c.description}</span><span className="block text-sm text-muted-foreground">Done. +{c.reward} coins</span></p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};

const ACTIVITY: ActivityLevel[] = ['Sedentary', 'Lightly Active', 'Moderately Active', 'Very Active'];

const TASTE_ROWS: { kind: 'saved' | 'logged' | 'viewed' | 'dismissed'; label: string; action: string; note: string }[] = [
  { kind: 'saved', label: 'Saved snacks', action: 'Forget', note: 'Your saved list stays; only its effect on picks is reset.' },
  { kind: 'logged', label: 'Logged snacks', action: 'Forget', note: 'Your log stays; only its effect on picks is reset.' },
  { kind: 'viewed', label: 'Snacks you opened', action: 'Clear', note: 'The last 30 snack pages you opened.' },
  { kind: 'dismissed', label: 'Marked "not for me"', action: 'Clear', note: 'These are never suggested again until you clear them.' },
];

/** What the app has learned from this account's own actions, with a reset for each signal. */
const TasteSection = () => {
  const { taste, dismissed, resetTaste, undismiss } = useUser();
  const toast = useToast();
  const learned = hasTaste(taste);
  const summary = useLoad(() => (learned ? getTasteSummary(taste) : Promise.resolve(null)), [JSON.stringify(taste)]);
  const s = summary.data;
  const likes = s ? [...s.categories, ...s.brands, ...s.words.slice(0, 5)] : [];
  // Categories by name, brands marked as brands, name words in quotes, so each chip says what kind of thing it is.
  const chip = (f: TasteFeature) => (f.kind === 'brand' ? `${f.label} (brand)` : f.kind === 'word' ? `"${f.label}"` : f.label);
  const reset = (kind: typeof TASTE_ROWS[number]['kind'] | 'all') => { resetTaste(kind); toast(kind === 'all' ? 'Your taste is reset' : 'Done', 'info'); };
  return (
    <Card className="mt-8 scroll-mt-24 p-5 md:p-6" id="taste">
      <h2 className="font-display text-xl font-semibold">Your taste</h2>
      <p className="mt-1 text-sm text-muted-foreground">Learned only from what you save, log, open or mark "not for me" here, and kept in this browser. It reorders snacks that already fit your diet, allergies, avoid list and goals, and never brings back anything they leave out.</p>
      {!learned ? (
        <p className="mt-4 rounded-tile bg-sand p-3 text-sm">Nothing learned yet. Save, log or open a few snacks, or tap "Not for me" on a pick.</p>
      ) : summary.error ? <div className="mt-4"><ErrorState message={summary.error} onRetry={summary.retry} /></div> : (
        <div className="mt-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold">You lean towards</h3>
            {summary.loading && !s ? <div className="skeleton mt-2 h-8 w-2/3" /> : likes.length ? (
              <ul className="mt-2 flex flex-wrap gap-2">
                {likes.map(f => <li key={f.label + f.key} className="rounded-full bg-primary-soft px-3 py-1 text-sm" title={f.from.length ? `From ${f.from.join(', ')}` : undefined}>
                  <span className="font-semibold">{chip(f)}</span>{f.from[0] && <span className="text-muted-foreground"> · from {f.from[0]}{f.from.length > 1 ? ` +${f.from.length - 1}` : ''}</span>}</li>)}
              </ul>
            ) : <p className="mt-1 text-sm text-muted-foreground">Nothing yet.</p>}
          </div>
          {s && s.fewer.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Fewer of</h3>
              <ul className="mt-2 flex flex-wrap gap-2">{s.fewer.map(f => <li key={f.label + f.key} className="rounded-full bg-sand px-3 py-1 text-sm">{chip(f)}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      <ul className="mt-5 divide-y divide-line/60">
        {TASTE_ROWS.map(r => (
          <li key={r.kind} className="flex items-center gap-3 py-3">
            <div className="flex-1"><p className="font-medium">{r.label} <span className="tabular text-muted-foreground">({taste[r.kind].length})</span></p><p className="text-xs text-muted-foreground">{r.note}</p></div>
            <Button variant="secondary" size="sm" disabled={!taste[r.kind].length} onClick={() => reset(r.kind)}>{r.action}</Button>
          </li>
        ))}
      </ul>
      {dismissed.length > 0 && (
        <details className="mt-2 rounded-tile bg-sand p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Snacks marked "not for me"</summary>
          <ul className="mt-2 space-y-1">{dismissed.map(x => (
            <li key={snackKey(x.snack)} className="flex items-center gap-2"><span className="flex-1 truncate">{x.snack.name}</span>
              <Button variant="ghost" size="sm" onClick={() => undismiss(x.snack)} aria-label={`Undo not for me: ${x.snack.name}`}>Undo</Button></li>
          ))}</ul>
        </details>
      )}
      <Button variant="danger" size="sm" className="mt-4" disabled={!learned} onClick={() => reset('all')}><RefreshIcon className="h-4 w-4" />Reset all taste</Button>
    </Card>
  );
};

export const SettingsPage = () => {
  const { profile, setProfile, session, logOut, deleteMyData, downloadMyData } = useUser();
  const { choice, setChoice } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<UserProfile>(profile!);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(profile);
  const num = (v: string) => (v.trim() === '' ? null : Math.max(0, Number(v)) || null);
  const guest = session?.id === 'guest';
  const { hash } = useLocation();
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }); }, [hash]);

  const invalid = !!(avoidProblem('allergies', draft.allergies) || avoidProblem('exclusions', draft.exclusions));
  const save = (e: React.FormEvent) => { e.preventDefault(); setProfile(draft); toast('Settings saved. New ideas use them now.'); };

  return (
    <div>
      <PageHeader title="Settings" subtitle="Change any answer. Ideas, Discover and warnings follow them straight away." />
      <form onSubmit={save} className="space-y-6">
        <Card className="p-5 md:p-6"><PreferenceFields value={draft} onChange={setDraft} /></Card>
        <Card className="p-5 md:p-6" id="about-you">
          <h2 className="font-display text-xl font-semibold">About you</h2>
          <p className="mb-4 mt-1 text-sm text-muted-foreground">Optional. Used only for the daily calorie estimate on Home.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="s-name"><input id="s-name" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className={inputClass} autoComplete="given-name" /></Field>
            <Field label="Activity" htmlFor="s-activity"><select id="s-activity" value={draft.activityLevel} onChange={e => setDraft({ ...draft, activityLevel: e.target.value as ActivityLevel })} className={inputClass}>{ACTIVITY.map(a => <option key={a}>{a}</option>)}</select></Field>
            <Field label="Age" htmlFor="s-age"><input id="s-age" type="number" inputMode="numeric" min="1" max="120" value={draft.age ?? ''} onChange={e => setDraft({ ...draft, age: num(e.target.value) })} className={inputClass} /></Field>
            <Field label="Height (cm)" htmlFor="s-height"><input id="s-height" type="number" inputMode="numeric" min="50" max="250" value={draft.height ?? ''} onChange={e => setDraft({ ...draft, height: num(e.target.value) })} className={inputClass} /></Field>
            <Field label="Weight (kg)" htmlFor="s-weight"><input id="s-weight" type="number" inputMode="decimal" min="20" max="300" value={draft.weight ?? ''} onChange={e => setDraft({ ...draft, weight: num(e.target.value) })} className={inputClass} /></Field>
          </div>
        </Card>
        <div className="sticky bottom-[5.5rem] z-20 flex gap-3 md:bottom-4">
          <Button type="submit" size="lg" disabled={!dirty || invalid} className="shadow-float">{dirty ? 'Save changes' : 'All changes saved'}</Button>
          {dirty && <Button variant="secondary" size="lg" onClick={() => setDraft(profile!)}>Undo</Button>}
        </div>
      </form>

      <TasteSection />

      <Card className="mt-6 p-5 md:p-6">
        <h2 className="font-display text-xl font-semibold">Appearance</h2>
        <div className="mt-3"><Segmented<ThemeChoice> label="Theme" value={choice} onChange={setChoice} options={[
          { value: 'system', label: 'System', icon: <MonitorIcon className="h-4 w-4" /> }, { value: 'light', label: 'Light', icon: <SunIcon className="h-4 w-4" /> }, { value: 'dark', label: 'Dark', icon: <MoonIcon className="h-4 w-4" /> }]} /></div>
      </Card>

      <Card className="mt-6 p-5 md:p-6" id="offline">
        <h2 className="font-display text-xl font-semibold">App and offline</h2>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">Without a connection, your saved snacks, history, log, settings and Your taste keep working, because they live in this browser. Snack pages and photos you opened recently stay viewable. New suggestions, search and photo scans need Smart Snack's server. Your diet, allergies, goals, pantry and the snacks you save, open or log are sent with requests so suggestions fit you, and aren't kept there. So are journal entries and scanned photos when you use those pages.</p>
        <InstallCard always />
      </Card>

      <Card className="mt-6 p-5 md:p-6">
        <h2 className="font-display text-xl font-semibold">Account and data</h2>
        <p className="mt-1 text-sm text-muted-foreground">{guest ? 'You are using Smart Snack without an account. Your data is kept in this browser.' : `Signed in as ${session?.name} (${session?.email}). Your suggestion history is saved to your account; everything else stays in this browser.`}</p>
        <p className="mt-2 text-sm text-muted-foreground">Your password stops someone opening your account in this app. What you save isn't encrypted, though: anyone who can get into this browser's files could read it, so use your own browser profile on a shared computer.</p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => void downloadMyData()}><DownloadIcon className="h-4 w-4" />Download my data</Button>
          <Button variant="secondary" onClick={logOut}><LogOutIcon className="h-4 w-4" />{guest ? 'Leave guest mode' : 'Log out'}</Button>
          <Button variant="danger" onClick={() => (confirmDelete ? void deleteMyData().then(ok => { if (!ok) { setConfirmDelete(false); toast("Couldn't reach Smart Snack, so nothing was deleted. Try again when you're online."); } }) : setConfirmDelete(true))}><Trash2Icon className="h-4 w-4" />{confirmDelete ? 'Tap again to delete everything' : guest ? 'Clear guest data' : 'Delete my account'}</Button>
        </div>
        {confirmDelete && <ErrorText className="mt-2">This removes your profile, log, saved snacks, history, journal and taste from this browser. It can't be undone.</ErrorText>}
      </Card>
    </div>
  );
};

export const MorePage = () => {
  const links: [string, string, React.ReactNode, string][] = [
    ['/ideas', 'Snack ideas', <SparklesIcon />, 'Ideas for a craving, activity or mood'],
    ['/journal', 'Mood journal', <MicIcon />, 'Write how you feel, get one healthy pick'],
    ['/pantry', 'My pantry', <PackageIcon />, 'Recipes from what you have'],
    ['/compare', 'Check and compare', <ScaleIcon />, 'Grade a label, compare up to 4 snacks'],
    ['/log', 'Snack log', <BookOpenIcon />, 'What you ate and how you felt'],
    ['/history', 'Suggestion history', <ClockIcon />, 'Every set of ideas you were shown'],
    ['/stats', 'Stats', <BarChartIcon />, 'Your snacking at a glance'],
    ['/challenges', 'Weekly challenges', <FlameIcon />, 'Earn SnackCoins'],
    ['/settings', 'Settings', <SettingsIcon />, 'Diet, allergies, goals, theme, account'],
    ['/about', 'About Smart Snack', <InfoIcon />, 'The model, its data and how good it is'],
  ];
  return (
    <div>
      <PageHeader title="More" />
      <Card className="divide-y divide-line/60 p-2">
        {links.map(([to, label, icon, hint]) => (
          <Link key={to} to={to} className="flex items-center gap-4 rounded-tile p-3 hover:bg-sand/60">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-sand text-primary">{icon}</span>
            <span className="flex-1"><span className="block font-semibold">{label}</span><span className="block text-sm text-muted-foreground">{hint}</span></span>
            <ChevronRightIcon className="h-5 w-5 text-muted-foreground" />
          </Link>
        ))}
      </Card>
      <p className="mt-6 px-2 text-xs leading-relaxed text-muted-foreground">Product data © Open Food Facts contributors (ODbL), photos CC BY-SA. Recipes and photos: USDA MyPlate Kitchen, not an endorsement by USDA. Foods: USDA FoodData Central. Health grades and moods are estimates, not medical advice.</p>
    </div>
  );
};

export const PageNotFound = () => {
  const { session } = useUser();
  const navigate = useNavigate();
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <span className="mb-4 grid h-16 w-16 place-items-center rounded-full bg-sand text-primary"><LeafIcon className="h-8 w-8" /></span>
      <h1 className="text-3xl font-bold">There's nothing on this page</h1>
      <p className="mt-2 max-w-sm text-muted-foreground">The link may be old or mistyped.</p>
      <Button className="mt-6" onClick={() => navigate(session ? '/home' : '/')}>Go to {session ? 'Home' : 'the start'}</Button>
    </div>
  );
};

