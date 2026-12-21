// The design system: every screen builds from these. Tokens are in src/index.css and tailwind.config.js.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { GeneratedSnack, Grade } from '../types';
import { AlertTriangleIcon, CheckCircle2Icon, ChevronLeftIcon, ClockIcon, ChevronRightIcon, HeartIcon, InfoIcon, LeafIcon, RefreshIcon, SparklesIcon, XIcon } from '../constants';
import { categoryLabel } from '../lib/rules';
import { WAKING_MESSAGE } from '../lib/api';
import { useUser } from '../contexts/AppContext';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------- buttons ----------
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'accent' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
};

export const Button: React.FC<ButtonProps> = ({ variant = 'primary', size = 'md', loading, className, children, disabled, type = 'button', ...rest }) => (
  <button
    type={type}
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    className={cx(
      'press inline-flex shrink-0 select-none items-center whitespace-nowrap justify-center gap-2 rounded-tile font-semibold transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
      size === 'sm' && 'h-9 px-4 text-sm', size === 'md' && 'h-11 px-5 text-[0.95rem]', size === 'lg' && 'h-14 px-7 text-base',
      variant === 'primary' && 'bg-primary text-primary-foreground hover:bg-primary/90',
      variant === 'accent' && 'bg-accent text-accent-foreground hover:bg-accent/90',
      variant === 'secondary' && 'bg-sand text-foreground hover:bg-line',
      variant === 'ghost' && 'text-foreground hover:bg-sand',
      variant === 'danger' && 'bg-danger-soft text-danger hover:bg-danger/15',
      className,
    )}
    {...rest}
  >
    {loading ? <Spinner className="h-4 w-4" /> : children}
  </button>
);

export const IconButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }> = ({ label, className, children, type = 'button', ...rest }) => (
  <button type={type} aria-label={label} title={label}
    className={cx('press grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground transition-colors hover:bg-sand', className)} {...rest}>
    {children}
  </button>
);

export const Spinner: React.FC<{ className?: string }> = ({ className = 'h-6 w-6' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className={cx('animate-spin', className)} aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-6.219-8.56" />
  </svg>
);

// ---------- surfaces ----------
export const Card: React.FC<React.HTMLAttributes<HTMLDivElement> & { tone?: 'surface' | 'sand' | 'forest'; ref?: React.Ref<HTMLDivElement> }> = ({ tone = 'surface', className, ...rest }) => (
  <div className={cx('rounded-card',
    tone === 'surface' && 'bg-surface shadow-lift', tone === 'sand' && 'bg-sand',
    tone === 'forest' && 'bg-primary text-primary-foreground', className)} {...rest} />
);

export const PageHeader: React.FC<{ title: string; subtitle?: string; back?: boolean; action?: React.ReactNode }> = ({ title, subtitle, back, action }) => {
  const navigate = useNavigate();
  return (
    <header className="mb-6 flex items-start gap-3">
      {back && <IconButton label="Go back" onClick={() => navigate(-1)} className="-ml-2 mt-0.5 bg-surface shadow-lift"><ChevronLeftIcon /></IconButton>}
      <div className="min-w-0 flex-1">
        <h1 className="text-[1.75rem] font-bold leading-tight md:text-[2.1rem]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-prose text-muted-foreground">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
};

export const Section: React.FC<{ title: string; to?: string; linkText?: string; children: React.ReactNode; className?: string }> = ({ title, to, linkText = 'See all', children, className }) => (
  <section className={cx('mt-8', className)}>
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      {to && <Link to={to} className="inline-flex items-center gap-0.5 rounded-full px-2 py-1 text-sm font-medium text-muted-foreground hover:text-foreground">{linkText}<ChevronRightIcon className="h-4 w-4" /></Link>}
    </div>
    {children}
  </section>
);

// ---------- form controls ----------
export const inputClass = 'w-full rounded-tile border border-line bg-surface px-4 py-3 text-foreground placeholder:text-muted-foreground transition-colors focus:border-primary focus:outline-none focus-visible:outline-none focus:ring-2 focus:ring-primary/25';

/** Error text: always the warning icon plus words, never colour alone. */
export const ErrorText: React.FC<{ id?: string; alert?: boolean; className?: string; children: React.ReactNode }> = ({ id, alert, className, children }) => (
  <p id={id} role={alert ? 'alert' : undefined} className={cx('flex items-start gap-1.5 text-sm text-danger', className)}>
    <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" /><span>{children}</span>
  </p>
);

export const Field: React.FC<{ label: string; htmlFor: string; hint?: string; error?: string; children: React.ReactNode; className?: string }> = ({ label, htmlFor, hint, error, children, className }) => (
  <div className={className}>
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold">{label}</label>
    {children}
    {error ? <ErrorText id={`${htmlFor}-error`} alert className="mt-1.5">{error}</ErrorText>
      : hint ? <p id={`${htmlFor}-hint`} className="mt-1.5 text-sm text-muted-foreground">{hint}</p> : null}
  </div>
);

export const Chip: React.FC<{ selected?: boolean; onClick?: () => void; children: React.ReactNode; className?: string; icon?: React.ReactNode }> = ({ selected, onClick, children, className, icon }) => (
  <button type="button" aria-pressed={selected} onClick={onClick}
    className={cx('press inline-flex h-10 shrink-0 items-center gap-2 rounded-tile border px-4 text-sm font-medium transition-colors',
      selected ? 'border-primary bg-primary text-primary-foreground' : 'border-line bg-surface text-foreground hover:border-primary/40', className)}>
    {icon}{children}
  </button>
);

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-tile bg-sand p-1">
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={cx('inline-flex h-9 items-center gap-1.5 rounded-tile px-4 text-sm font-medium transition-colors',
            value === o.value ? 'bg-surface text-foreground shadow-lift' : 'text-muted-foreground hover:text-foreground')}>
          {o.icon}{o.label}
        </button>
      ))}
    </div>
  );
}

export const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }> = ({ checked, onChange, label, hint }) => (
  <label className="flex cursor-pointer items-start justify-between gap-4 py-2">
    <span><span className="block text-sm font-semibold">{label}</span>{hint && <span className="block text-sm text-muted-foreground">{hint}</span>}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="peer sr-only" />
    <span aria-hidden="true" className={cx('relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent', checked ? 'bg-primary' : 'bg-line')}>
      <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-transform duration-200 ease-out', checked ? 'translate-x-[1.375rem]' : 'translate-x-0.5')} />
    </span>
  </label>
);

// ---------- grades: the product's signature ----------
const GRADE_BG: Record<Grade, string> = { A: 'bg-grade-a text-white', B: 'bg-grade-b text-[#10240a]', C: 'bg-grade-c text-[#2b2300]', D: 'bg-grade-d text-[#2a1400]', E: 'bg-grade-e text-white' };

export const GradeBadge: React.FC<{ grade: Grade; className?: string }> = ({ grade, className = 'h-8 w-8 text-base' }) => (
  <span className={cx('inline-grid shrink-0 place-items-center rounded-[0.6rem] font-display font-bold', GRADE_BG[grade], className)} role="img" aria-label={`Health grade ${grade}, from the trained model`} title="Health grade from the trained model">{grade}</span>
);

/** Where a result came from. Every grade, mood or suggestion on screen says so (see /about). */
export type ResultSource = 'model' | 'rules' | 'rules+model';
const SOURCE_TEXT: Record<ResultSource, string> = { model: 'Trained model', rules: 'Keyword rules', 'rules+model': 'Keyword rules + trained model' };
export const SourceTag: React.FC<{ source: ResultSource; what?: string; className?: string }> = ({ source, what, className }) => (
  <Link to="/about" className={cx('inline-flex items-center gap-1.5 rounded-tile bg-sand px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground', className)}>
    <span aria-hidden="true" className={cx('h-1.5 w-1.5 rounded-full', source === 'model' ? 'bg-primary' : 'bg-accent')} />
    {what ? `${what}: ` : ''}{SOURCE_TEXT[source]}
  </Link>
);

/** The A to E strip with the snack's own letter raised, like the label on a pack. */
export const GradeScale: React.FC<{ grade: Grade; size?: 'sm' | 'lg' }> = ({ grade, size = 'sm' }) => (
  <div className="flex items-end" role="img" aria-label={`Health grade ${grade} on a scale from A (best) to E, from the trained model`}>
    {(['A', 'B', 'C', 'D', 'E'] as Grade[]).map((g, i) => (
      <span key={g} aria-hidden="true" className={cx('grid place-items-center font-display font-bold transition-transform', GRADE_BG[g],
        g === grade
          ? cx('z-10 rounded-[0.7rem] ring-2 ring-surface', size === 'lg' ? 'h-14 w-12 text-3xl' : 'h-9 w-8 text-lg')
          : cx('opacity-35', size === 'lg' ? 'h-10 w-9 text-lg' : 'h-6 w-6 text-xs', i === 0 && 'rounded-l-[0.6rem]', i === 4 && 'rounded-r-[0.6rem]'))}>{g}</span>
    ))}
  </div>
);

// ---------- snacks ----------
export const kindLabel = (s: GeneratedSnack) =>
  s.kind === 'recipe' ? 'Homemade recipe' : s.kind === 'estimate' ? 'Typical recipe' : s.kind === 'food' ? 'Everyday food'
    : s.kind === 'pairing' ? 'Pantry pairing' : s.category ? categoryLabel(s.category)
    // Snacks saved before categories came from the server only carry the Open Food Facts sub-group. Any other
    // sub-group ("Offals", "One-dish meals", "Pizza pies and quiches") is Open Food Facts' filing, not a label to show.
    : s.subgroup && SUBGROUP_CATEGORY[s.subgroup] ? categoryLabel(SUBGROUP_CATEGORY[s.subgroup]) : 'Packaged food';

const SUBGROUP_CATEGORY: Record<string, string> = {
  Sweets: 'sweets', 'Chocolate products': 'chocolate', 'Biscuits and cakes': 'biscuits', Pastries: 'pastries', Nuts: 'nuts',
  Appetizers: 'crisps', 'Salty and fatty products': 'crisps', 'Dried fruits': 'dried-fruit',
};

/** The snack's real photo (recipe photo or Open Food Facts pack shot). A quiet placeholder shows until it arrives
 * (a first product photo can take several seconds through the proxy) and stays, saying "No photo", when there is none. */
export const SnackPhoto: React.FC<{ snack: GeneratedSnack; className?: string; eager?: boolean; small?: boolean }> = ({ snack, className, eager, small }) => {
  // Reset during render when the photo changes (not in an effect, which could undo an onLoad that already fired).
  const [seen, setSeen] = useState<{ url?: string; state: 'loading' | 'loaded' | 'failed' }>({ url: snack.imageUrl, state: 'loading' });
  if (seen.url !== snack.imageUrl) setSeen({ url: snack.imageUrl, state: 'loading' });
  const state = seen.url === snack.imageUrl ? seen.state : 'loading';
  const setState = (s: 'loaded' | 'failed') => setSeen({ url: snack.imageUrl, state: s });
  const photo = !!snack.imageUrl && state !== 'failed';
  return (
    <div className={cx('relative grid h-full w-full place-items-center bg-sand text-muted-foreground', className)} data-photo={photo ? state : 'none'}>
      {state !== 'loaded' && (
        <span className="flex flex-col items-center gap-1 text-xs"><LeafIcon className={small ? 'h-5 w-5 opacity-60' : 'h-7 w-7 opacity-60'} />{!photo && <span className={small ? 'sr-only' : ''}>No photo</span>}</span>
      )}
      {photo && <img src={snack.imageUrl} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" onLoad={() => setState('loaded')} onError={() => setState('failed')}
        className={cx('absolute inset-0 h-full w-full transition-opacity duration-300', state === 'loaded' ? 'opacity-100' : 'opacity-0', snack.kind === 'product' ? 'object-contain p-3' : 'object-cover', className)} />}
    </div>
  );
};

export const SaveButton: React.FC<{ snack: GeneratedSnack; className?: string }> = ({ snack, className }) => {
  const { isSaved, toggleSave } = useUser();
  const toast = useToast();
  const saved = isSaved(snack);
  return (
    <IconButton label={saved ? `Remove ${snack.name} from saved` : `Save ${snack.name}`} aria-pressed={saved}
      onClick={e => { e.preventDefault(); e.stopPropagation(); const now = toggleSave(snack); toast(now ? 'Saved' : 'Removed from saved', now ? 'success' : 'info'); }}
      className={cx('bg-surface/90 shadow-lift backdrop-blur hover:bg-surface', saved ? 'text-accent' : 'text-foreground', className)}>
      <HeartIcon className={cx('h-5 w-5', saved && 'fill-current')} />
    </IconButton>
  );
};

const facts = (s: GeneratedSnack) => s.nutrition
  ? `${Math.round(s.nutrition.calories)} kcal · ${Math.round(s.nutrition.protein * 10) / 10} g protein`
  : '';

/** Photo card for rails and grids. With onDismiss it offers "Not for me". */
export const SnackTile: React.FC<{ snack: GeneratedSnack; onOpen: () => void; className?: string; note?: string; onDismiss?: () => void }> = ({ snack, onOpen, className, note, onDismiss }) => (
  <article className={cx('group relative flex w-full flex-col overflow-hidden rounded-card bg-surface shadow-lift', className)}>
    <div className="relative aspect-[4/3] overflow-hidden">
      <SnackPhoto snack={snack} />
      <div className="absolute left-3 top-3"><GradeBadge grade={snack.grade} /></div>
      <SaveButton snack={snack} className="absolute right-2 top-2 z-10" />
    </div>
    <div className="flex flex-1 flex-col p-4">
      <p className="text-xs font-medium text-muted-foreground">{kindLabel(snack)}</p>
      <h3 className="mt-0.5 line-clamp-2 font-display text-[1.05rem] font-semibold leading-snug">
        {/* The whole card opens the snack; the link keeps it keyboard and screen-reader friendly. */}
        <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0 after:content-[''] focus-visible:outline-none group-focus-within:underline">{snack.name}</button>
      </h3>
      {snack.brand && <p className="line-clamp-1 text-sm text-muted-foreground">{snack.brand}</p>}
      <div className="mt-auto pt-3">
        {snack.personalReason && (
          <p className="mb-2 flex items-start gap-1.5 text-xs font-medium text-primary"><SparklesIcon className="mt-px h-3.5 w-3.5 shrink-0" />{snack.personalReason}</p>
        )}
        {snack.allergyConflicts && snack.allergyConflicts.length > 0 && (
          <p className="mb-2 inline-flex items-center gap-1 rounded-tile bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger"><AlertTriangleIcon className="h-3.5 w-3.5" />Lists {snack.allergyConflicts.join(', ')}</p>
        )}
        <p className="tabular text-sm text-muted-foreground">{note ?? facts(snack)}</p>
        {onDismiss && (
          // Above the card-wide link (z-10) so it can be pressed on its own.
          <button type="button" onClick={onDismiss} aria-label={`Not for me: ${snack.name}`}
            className="relative z-10 -mb-1 -ml-1 mt-2 inline-flex min-h-[2.25rem] items-center gap-1 rounded-full px-2 text-xs font-semibold text-muted-foreground hover:bg-sand hover:text-foreground">
            <XIcon className="h-3.5 w-3.5" />Not for me
          </button>
        )}
      </div>
    </div>
  </article>
);

/** Compact list row (history, log, journal). */
export const SnackRow: React.FC<{ snack: GeneratedSnack; onOpen: () => void; meta?: React.ReactNode; trailing?: React.ReactNode }> = ({ snack, onOpen, meta, trailing }) => (
  <div className="relative flex items-center gap-3 rounded-tile p-2 transition-colors hover:bg-sand/60">
    <div className="h-14 w-14 shrink-0 overflow-hidden rounded-tile"><SnackPhoto snack={snack} small className={snack.kind === 'product' ? '!p-1' : ''} /></div>
    <div className="min-w-0 flex-1">
      <button type="button" onClick={onOpen} className="line-clamp-1 text-left font-semibold after:absolute after:inset-0 after:content-['']">{snack.name}</button>
      <p className="line-clamp-1 text-sm text-muted-foreground">{meta ?? (snack.reason || kindLabel(snack))}</p>
    </div>
    <GradeBadge grade={snack.grade} className="h-7 w-7 text-sm" />
    {trailing && <div className="relative z-10">{trailing}</div>}
  </div>
);

// ---------- states ----------
export const TileSkeleton: React.FC<{ className?: string }> = ({ className }) => (
  <div className={cx('overflow-hidden rounded-card bg-surface shadow-lift', className)} aria-hidden="true">
    <div className="skeleton aspect-[4/3] !rounded-none" />
    <div className="space-y-2 p-4"><div className="skeleton h-3 w-1/3" /><div className="skeleton h-4 w-4/5" /><div className="skeleton h-3 w-1/2" /></div>
  </div>
);

export const Loading: React.FC<{ label?: string }> = ({ label = 'Loading' }) => (
  <div role="status" className="flex items-center justify-center gap-2 py-10 text-muted-foreground"><Spinner className="h-5 w-5" />{label}…</div>
);

export const EmptyState: React.FC<{ icon?: React.ReactNode; title: string; body?: string; action?: React.ReactNode }> = ({ icon, title, body, action }) => (
  <div className="flex flex-col items-center rounded-card border border-dashed border-line px-6 py-10 text-center">
    {icon && <div className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-sand text-primary">{icon}</div>}
    <h3 className="font-display text-lg font-semibold">{title}</h3>
    {body && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** The hosted model is starting: a status with a Retry, never an error. Used by the banner and by every page's ErrorState. */
export const WakingNotice: React.FC<{ onRetry?: () => void; className?: string }> = ({ onRetry, className }) => (
  <div role="status" className={cx('flex flex-col items-start gap-3 rounded-card bg-sand p-4 text-foreground sm:flex-row sm:items-center', className)}>
    <ClockIcon className="h-5 w-5 shrink-0 text-muted-foreground" />
    <p className="flex-1 text-sm"><span className="font-semibold">{WAKING_MESSAGE}</span>
      <span className="block text-muted-foreground">Smart Snack's server sleeps when nobody has used it for a while. Your snacks load when it's ready.</span></p>
    {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} className="!bg-surface"><RefreshIcon className="h-4 w-4" />Retry</Button>}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => message === WAKING_MESSAGE ? <WakingNotice onRetry={onRetry} /> : (
  <div role="alert" className="flex flex-col items-start gap-3 rounded-card bg-danger-soft p-4 text-danger sm:flex-row sm:items-center">
    <AlertTriangleIcon className="h-5 w-5 shrink-0" />
    <p className="flex-1 text-sm font-medium">{message}</p>
    {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} className="!bg-surface text-foreground"><RefreshIcon className="h-4 w-4" />Try again</Button>}
  </div>
);

export const Notice: React.FC<{ tone?: 'info' | 'warn' | 'good'; children: React.ReactNode; className?: string }> = ({ tone = 'info', children, className }) => (
  <div className={cx('flex gap-3 rounded-tile p-3 text-sm',
    tone === 'info' && 'bg-sand text-foreground', tone === 'warn' && 'bg-danger-soft text-danger', tone === 'good' && 'bg-primary-soft text-foreground', className)}>
    {tone === 'warn' ? <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" /> : tone === 'good' ? <CheckCircle2Icon className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <InfoIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
    <div>{children}</div>
  </div>
);

// ---------- calorie gauge (segmented arc) ----------
export const CalorieGauge: React.FC<{ value: number; goal: number }> = ({ value, goal }) => {
  const segments = 12, filled = Math.min(segments, Math.round((value / goal) * segments));
  return (
    <svg viewBox="0 0 200 112" className="h-auto w-full max-w-[15rem]" role="img" aria-label={`${value} of ${goal} kcal today`}>
      {Array.from({ length: segments }, (_, i) => {
        const a = Math.PI * (1 - (i + 0.5) / segments);
        const x = 100 + 80 * Math.cos(a), y = 100 - 80 * Math.sin(a);
        return <rect key={i} x={x - 9} y={y - 13} width="18" height="26" rx="7" transform={`rotate(${90 - (a * 180) / Math.PI} ${x} ${y})`}
          className={i < filled ? 'fill-accent' : 'fill-sand'} />;
      })}
    </svg>
  );
};

// ---------- toasts ----------
type Toast = { id: number; text: string; tone: 'success' | 'info' | 'error' };
const ToastContext = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const dismiss = (id: number) => setToasts(t => t.filter(x => x.id !== id));
  const show = useCallback((text: string, tone: Toast['tone'] = 'success') => {
    const id = ++next.current;
    setToasts(t => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => dismiss(id), 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {toasts.map(t => (
          <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex animate-rise items-center gap-3 rounded-tile bg-foreground py-2 pl-4 pr-2 text-sm font-medium text-background shadow-float">
            {t.tone === 'error' ? <AlertTriangleIcon className="h-4 w-4 text-accent" /> : <CheckCircle2Icon className="h-4 w-4 text-accent" />}
            {t.text}
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="grid h-7 w-7 place-items-center rounded-full hover:bg-background/15"><XIcon className="h-4 w-4" /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
