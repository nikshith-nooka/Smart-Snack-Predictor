// Welcome, local sign-up / log-in, and the short optional setup (food likes, diet, things to avoid, goals).
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useUser } from '../contexts/AppContext';
import type { Budget, Category, DietaryPreference, Goal, Grade, UserProfile } from '../types';
import { ALLERGY_CHOICES, avoidProblem, CATEGORIES, emptyProfile, parseList } from '../lib/rules';
import { getSnackDetails } from '../lib/api';
import { signUpProblem } from '../lib/accounts';
import { AccountError } from '../lib/server';
import { Button, Chip, ErrorText, Field, GradeBadge, IconButton, Segmented, inputClass, useToast } from './ui';
import { ChevronLeftIcon, LeafIcon, ScanIcon, SparklesIcon } from '../constants';
import bruschetta from '../assets/photos/avocado-breakfast-bruschetta.jpg';
import appleWedges from '../assets/photos/apple-wedges-pumpkin-almond-butter.jpg';
import yogurtPops from '../assets/photos/banana-cocoa-yogurt-pops.jpg';

const HERO = [
  { id: 'apple-wedges-pumpkin-almond-butter', src: appleWedges, alt: 'Green apple wedges around a bowl of pumpkin almond butter' },
  { id: 'avocado-breakfast-bruschetta', src: bruschetta, alt: 'Toasted bread topped with avocado, tomato and soft cheese' },
  { id: 'banana-cocoa-yogurt-pops', src: yogurtPops, alt: 'Frozen banana and cocoa yogurt pops' },
];

/** Grade and calories for the hero photos, read from the backend; hidden when it is not reachable. */
const useHeroFacts = () => {
  const [facts, setFacts] = useState<Record<string, { grade: Grade; kcal: number; name: string }>>({});
  useEffect(() => {
    let live = true;
    Promise.allSettled(HERO.map(h => getSnackDetails(h.id, emptyProfile()))).then(rs => {
      if (!live) return;
      const out: typeof facts = {};
      rs.forEach((r, i) => { if (r.status === 'fulfilled') out[HERO[i].id] = { grade: r.value.grade, kcal: Math.round(r.value.nutrition.calories), name: r.value.name }; });
      setFacts(out);
    });
    return () => { live = false; };
  }, []);
  return facts;
};

const FactTag: React.FC<{ fact?: { grade: Grade; kcal: number; name: string }; className: string }> = ({ fact, className }) => fact ? (
  <div className={`absolute flex animate-fade-in items-center gap-2 rounded-full bg-surface/95 py-1 pl-1 pr-3 text-xs font-semibold shadow-float backdrop-blur ${className}`}>
    <GradeBadge grade={fact.grade} className="h-6 w-6 text-xs !rounded-full" />
    <span className="tabular">{fact.kcal} kcal / 100 g</span>
  </div>
) : null;

export const WelcomePage = () => {
  const navigate = useNavigate();
  const { continueAsGuest } = useUser();
  const facts = useHeroFacts();
  return (
    <div className="min-h-dvh animate-fade-in bg-background">
      <div className="mx-auto grid min-h-dvh max-w-6xl items-center gap-10 px-5 py-8 md:grid-cols-[1.05fr_1fr] md:px-10">
        {/* Photos first on phones, like the app's own cards. */}
        <div className="relative order-1 mx-auto w-full max-w-md md:order-2 md:max-w-none">
          <div className="grid grid-cols-5 grid-rows-6 gap-3" style={{ aspectRatio: '1 / 1.02' }}>
            <figure className="relative col-span-3 row-span-4 overflow-hidden rounded-[1.75rem] shadow-float">
              <img src={HERO[0].src} alt={HERO[0].alt} className="h-full w-full object-cover" />
            </figure>
            <figure className="relative col-span-2 row-span-3 overflow-hidden rounded-[1.75rem] shadow-lift">
              <img src={HERO[1].src} alt={HERO[1].alt} className="h-full w-full object-cover" />
            </figure>
            <figure className="relative col-span-2 row-span-3 overflow-hidden rounded-[1.75rem] shadow-lift">
              <img src={HERO[2].src} alt={HERO[2].alt} className="h-full w-full object-cover" />
            </figure>
            <div className="col-span-3 row-span-2 flex items-center rounded-[1.75rem] bg-primary p-5 text-primary-foreground">
              <p className="font-display text-lg font-semibold leading-snug">Every snack gets a grade from A to E.</p>
            </div>
          </div>
          <FactTag fact={facts[HERO[0].id]} className="left-3 top-3" />
          <FactTag fact={facts[HERO[1].id]} className="right-3 top-[38%]" />
          <FactTag fact={facts[HERO[2].id]} className="bottom-[12%] right-3" />
        </div>

        <div className="order-2 md:order-1">
          <p className="mb-5 inline-flex items-center gap-2 font-display text-lg font-bold text-primary"><span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-primary-foreground"><LeafIcon className="h-5 w-5" /></span>Smart Snack</p>
          <h1 className="text-[2.6rem] font-bold leading-[1.02] md:text-[4rem]">Know your snack before the first bite.</h1>
          <p className="mt-4 max-w-md text-lg text-muted-foreground">Health grades, snack ideas that skip what you avoid, and a barcode scanner. No outside AI service sees what you eat.</p>
          <ul className="mt-6 space-y-3 text-[0.95rem]">
            <li className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-foreground"><SparklesIcon className="h-4 w-4" /></span>Ideas that fit your diet, mood and pantry</li>
            <li className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-accent-soft text-foreground"><ScanIcon className="h-4 w-4" /></span>Scan a barcode or a photo of the snack</li>
          </ul>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button size="lg" className="animate-pulse-glow" onClick={() => navigate('/signup')}>Create an account</Button>
            <Button size="lg" variant="secondary" onClick={() => navigate('/login')}>Log in</Button>
          </div>
          <button type="button" onClick={continueAsGuest} className="mt-4 text-sm font-semibold text-primary underline decoration-primary/40 hover:decoration-primary">Continue without an account</button>
          <Link to="/about" className="mt-3 block text-sm text-muted-foreground underline hover:text-foreground">How the grades work</Link>
          <p className="mt-8 max-w-md text-xs text-muted-foreground">Photos: USDA MyPlate Kitchen. Not an endorsement by USDA. Without an account, everything stays in this browser. An account also keeps your suggestion history on our server.</p>
        </div>
      </div>
    </div>
  );
};

export const AuthPage: React.FC<{ mode: 'signup' | 'login' }> = ({ mode }) => {
  const { signUp, logInWith, continueAsGuest } = useUser();
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';
  const { search } = useLocation(); // keeps ?next= when switching between log in and sign up

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (signup) {
        const problem = signUpProblem(name, email, password);
        if (problem) { setError(problem); return; }
        await signUp(name, email, password);
        toast('Account created'); // PublicOnly moves on to setup, keeping ?next=
      } else if (!(await logInWith(email, password))) {
        setError({ message: "That email and password don't match an account." });
      }
    } catch (err) {
      setError(err instanceof AccountError ? { field: err.field, message: err.message } : { message: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const describedBy = (f: string) => (error?.field === f ? `${f}-error` : undefined);
  return (
    <div className="min-h-dvh bg-background px-5 py-6">
      <div className="mx-auto max-w-md">
        <IconButton label="Back to welcome" onClick={() => navigate('/')} className="-ml-2 bg-surface shadow-lift"><ChevronLeftIcon /></IconButton>
        <h1 className="mt-6 text-[2rem] font-bold">{signup ? 'Create your account' : 'Welcome back'}</h1>
        <p className="mt-1 text-muted-foreground">{signup ? 'Your suggestion history is kept with your account, so you can see it on any device.' : 'Log in with the email you signed up with.'}</p>
        <form onSubmit={submit} noValidate className="mt-8 space-y-5">
          {signup && (
            <Field label="Your name" htmlFor="name" error={error?.field === 'name' ? error.message : undefined}>
              <input id="name" autoComplete="given-name" value={name} onChange={e => setName(e.target.value)} className={inputClass} aria-invalid={error?.field === 'name'} aria-describedby={describedBy('name')} />
            </Field>
          )}
          <Field label="Email" htmlFor="email" error={error?.field === 'email' ? error.message : undefined}>
            <input id="email" type="email" inputMode="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className={inputClass} aria-invalid={error?.field === 'email'} aria-describedby={describedBy('email')} />
          </Field>
          <Field label="Password" htmlFor="password" hint={signup ? 'At least 8 characters. There is no password reset, so keep it safe.' : undefined} error={error?.field === 'password' ? error.message : undefined}>
            <input id="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)} className={inputClass} aria-invalid={error?.field === 'password'} aria-describedby={describedBy('password') ?? (signup ? 'password-hint' : undefined)} />
          </Field>
          {error && !error.field && <ErrorText alert className="font-medium">{error.message}</ErrorText>}
          <Button type="submit" size="lg" className="w-full" loading={busy}>{signup ? 'Create account' : 'Log in'}</Button>
        </form>
        <p className="mt-6 text-center text-sm text-muted-foreground">
          {signup ? <>Already have one? <Link to={{ pathname: '/login', search }} className="font-semibold text-primary underline">Log in</Link></> : <>New here? <Link to={{ pathname: '/signup', search }} className="font-semibold text-primary underline">Create an account</Link></>}
        </p>
        <p className="mt-2 text-center text-sm"><button type="button" onClick={continueAsGuest} className="font-semibold text-muted-foreground underline hover:text-foreground">Continue without an account</button></p>
      </div>
    </div>
  );
};

const DIETS: DietaryPreference[] = ['Vegetarian', 'Vegan', 'Gluten-Free', 'Keto'];
const GOALS: { id: Goal; hint: string }[] = [
  { id: 'Eat Healthier', hint: 'Only A and B grades in your ideas' },
  { id: 'Lose Weight', hint: 'Lighter snacks first' },
  { id: 'Gain Muscle', hint: 'More protein first' },
  { id: 'Maintain Weight', hint: 'Used for your calorie estimate' },
];

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

/** The setup questions; also used in Settings, where every answer can be changed. */
export const PreferenceFields: React.FC<{ step?: number; value: UserProfile; onChange: (p: UserProfile) => void }> = ({ step, value: p, onChange }) => {
  const [otherAllergies, setOtherAllergies] = useState(p.allergies.filter(a => !ALLERGY_CHOICES.includes(a)).join(', '));
  const [exclusions, setExclusions] = useState(p.exclusions.join(', '));
  const show = (n: number) => step === undefined || step === n;
  const chosen = p.allergies.filter(a => ALLERGY_CHOICES.includes(a));
  const setAllergyText = (text: string) => { setOtherAllergies(text); onChange({ ...p, allergies: [...chosen, ...parseList(text)] }); };
  return (
    <div className="space-y-8">
      {show(0) && (
        <fieldset>
          <legend className="font-display text-xl font-semibold">What do you like to snack on?</legend>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">Home shows more of these. Pick any.</p>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map(c => <Chip key={c.id} selected={p.favouriteCategories.includes(c.id)} onClick={() => onChange({ ...p, favouriteCategories: toggle<Category>(p.favouriteCategories, c.id) })}>{c.label}</Chip>)}
          </div>
        </fieldset>
      )}
      {show(1) && (
        <fieldset>
          <legend className="font-display text-xl font-semibold">Do you follow a diet?</legend>
          <p className="mb-3 mt-1 text-sm text-muted-foreground">Ideas and search only show snacks that fit. Vegan, vegetarian and gluten-free come from the pack's label; keto means 10 g of carbs or less per 100 g.</p>
          <div className="flex flex-wrap gap-2">
            {DIETS.map(d => <Chip key={d} selected={p.dietaryPreferences.includes(d)} onClick={() => onChange({ ...p, dietaryPreferences: toggle(p.dietaryPreferences, d) })}>{d}</Chip>)}
          </div>
        </fieldset>
      )}
      {show(2) && (
        <fieldset className="space-y-5">
          <div>
            <legend className="font-display text-xl font-semibold">Anything to avoid?</legend>
            <p className="mb-3 mt-1 text-sm text-muted-foreground">We leave out snacks whose label or ingredients mention these, and warn you on any snack that does. Allergy data is incomplete, so always check the pack.</p>
            <div className="flex flex-wrap gap-2">
              {ALLERGY_CHOICES.map(a => <Chip key={a} selected={p.allergies.includes(a)} onClick={() => onChange({ ...p, allergies: toggle(p.allergies, a) })}>{a}</Chip>)}
            </div>
          </div>
          <Field label="Other allergies" htmlFor="other-allergies" hint="Separate with commas, for example: mustard, celery" error={avoidProblem('allergies', p.allergies) ?? undefined}>
            <input id="other-allergies" value={otherAllergies} onChange={e => setAllergyText(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Ingredients you'd rather skip" htmlFor="exclusions" hint="Not allergies, just things you don't want, for example: palm oil, coconut" error={avoidProblem('exclusions', p.exclusions) ?? undefined}>
            <input id="exclusions" value={exclusions} onChange={e => { setExclusions(e.target.value); onChange({ ...p, exclusions: parseList(e.target.value) }); }} className={inputClass} />
          </Field>
        </fieldset>
      )}
      {show(3) && (
        <fieldset className="space-y-6">
          <div>
            <legend className="font-display text-xl font-semibold">What are you aiming for?</legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {GOALS.map(g => (
                <button key={g.id} type="button" aria-pressed={p.goals.includes(g.id)} onClick={() => onChange({ ...p, goals: toggle(p.goals, g.id) })}
                  className={`press rounded-tile border p-4 text-left transition-colors ${p.goals.includes(g.id) ? 'border-primary bg-primary-soft' : 'border-line bg-surface hover:border-primary/40'}`}>
                  <span className="block font-semibold">{g.id}</span>
                  <span className="block text-sm text-muted-foreground">{g.hint}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="text-sm font-semibold">Snack budget</p>
            <p className="mb-2 text-sm text-muted-foreground">Saved for later: the snack data has no prices, so this doesn't change results yet.</p>
            <Segmented<Budget | 'none'> label="Snack budget" value={p.budget ?? 'none'} onChange={v => onChange({ ...p, budget: v === 'none' ? null : v })}
              options={[{ value: 'none', label: 'Not set' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
          </div>
        </fieldset>
      )}
    </div>
  );
};

const STEPS = 4;

export const SetupPage = () => {
  const { profile, setProfile } = useUser();
  const navigate = useNavigate();
  const location = useLocation();
  const [draft, setDraft] = useState<UserProfile>(() => profile ?? emptyProfile());
  const [step, setStep] = useState(0);
  useEffect(() => { if (profile && !draft.name) setDraft(d => ({ ...d, name: profile.name })); }, [profile]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (p: UserProfile) => {
    if (avoidProblem('allergies', p.allergies) || avoidProblem('exclusions', p.exclusions)) { setStep(2); return; } // where the message is
    setProfile({ ...p, setupDone: true }); navigate((location.state as { from?: string } | null)?.from ?? '/home', { replace: true });
  };
  const next = () => (step === STEPS - 1 ? finish(draft) : setStep(step + 1));

  return (
    <div className="min-h-dvh bg-background px-5 py-6">
      <div className="mx-auto flex min-h-[calc(100dvh-3rem)] max-w-xl flex-col">
        <div className="flex items-center gap-3">
          {step > 0 ? <IconButton label="Previous question" onClick={() => setStep(step - 1)} className="-ml-2 bg-surface shadow-lift"><ChevronLeftIcon /></IconButton> : <span className="h-10 w-10" />}
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-sand" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step + 1}>
            <div className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out" style={{ width: `${((step + 1) / STEPS) * 100}%` }} />
          </div>
          <button type="button" onClick={() => finish(draft)} className="rounded-full px-3 py-2 text-sm font-semibold text-muted-foreground hover:text-foreground">Skip setup</button>
        </div>
        <p className="mt-6 text-sm font-medium text-muted-foreground">Question {step + 1} of {STEPS}. Everything here is optional and can be changed in Settings.</p>
        <div key={step} className="mt-4 flex-1 animate-rise">
          <PreferenceFields step={step} value={draft} onChange={setDraft} />
        </div>
        <div className="sticky bottom-0 mt-8 flex gap-3 bg-background py-4">
          <Button variant="secondary" size="lg" className="flex-1" onClick={() => (step === STEPS - 1 ? finish(draft) : setStep(step + 1))}>Skip</Button>
          <Button size="lg" className="flex-[2]" onClick={next}>{step === STEPS - 1 ? 'Show my snacks' : 'Continue'}</Button>
        </div>
      </div>
    </div>
  );
};
