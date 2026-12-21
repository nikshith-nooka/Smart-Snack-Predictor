import { useState } from 'react';
import { Link } from 'react-router-dom';
import { askHelp, REPORT_URL, type HelpAnswer } from '../lib/help';
import { Button, Card, inputClass, PageHeader } from './ui';

// Copied from backend/models/*_metrics.json; src/lib/about.test.ts fails if they drift apart.
export const ABOUT_METRICS = {
  nutriscore: { model: 'hist_gradient_boosting', testAccuracy: 0.954, testMacroF1: 0.891, testRows: 50373, trainRows: 235072 },
  mood: { testAccuracy: 0.693, testMacroF1: 0.519, testRows: 4375 },
};

/** Answers questions about this app from its own written answers (lib/help.ts), offline. */
const AskHelp = () => {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState<{ q: string; a: HelpAnswer | null } | null>(null);
  return (
    <Card className="p-5">
      <h2 className="text-xl font-semibold">Ask about Smart Snack</h2>
      <p className="mt-1 text-sm text-muted-foreground">Answers come from this app's own help text, work offline, and cover this app only.</p>
      <form className="mt-3 flex gap-2" onSubmit={e => { e.preventDefault(); if (q.trim()) setAsked({ q: q.trim(), a: askHelp(q) }); }}>
        <label htmlFor="help-q" className="sr-only">Your question</label>
        <input id="help-q" value={q} onChange={e => setQ(e.target.value)} maxLength={200} placeholder="e.g. Does it work offline?" className={`${inputClass} min-w-0 flex-1`} />
        <Button type="submit">Ask</Button>
      </form>
      {asked && (
        <div className="mt-4 rounded-tile bg-sand p-4" aria-live="polite">
          {asked.a ? (
            <>
              <p className="text-sm font-semibold">{asked.a.q}</p>
              <p className="mt-1 text-muted-foreground">{asked.a.a}</p>
              {asked.a.link && (asked.a.link.startsWith('/')
                ? <Link className="mt-2 inline-block font-semibold text-primary underline" to={asked.a.link}>Open it</Link>
                : <a className="mt-2 inline-block font-semibold text-primary underline" href={asked.a.link} target="_blank" rel="noreferrer">Open GitHub issues</a>)}
            </>
          ) : <p className="text-muted-foreground">I don't have an answer about that. I only know about Smart Snack itself.</p>}
        </div>
      )}
      <p className="mt-3 text-sm"><a className="font-semibold text-primary underline" href={REPORT_URL} target="_blank" rel="noreferrer">Report a problem</a></p>
    </Card>
  );
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export const AboutPage = () => {
  const { nutriscore: n, mood: m } = ABOUT_METRICS;
  return (
    <article className="space-y-5">
      <PageHeader title="About Smart Snack" subtitle="Where every grade and suggestion comes from, and how good it is." />

      <Card className="p-5">
        <h2 className="text-xl font-semibold">Health grade (A to E)</h2>
        <p className="mt-2 text-muted-foreground">
          <strong className="text-foreground">Source: trained model.</strong> A gradient-boosted tree classifier reads the nine
          per-100 g nutrients on the label and predicts the official Nutri-Score grade. It was trained on {n.trainRows.toLocaleString('en')} snacks
          from Open Food Facts and tested once on {n.testRows.toLocaleString('en')} snacks it never saw.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-center">
          <div className="rounded-tile bg-sand p-3"><dt className="text-sm text-muted-foreground">Test accuracy</dt><dd className="text-2xl font-bold">{pct(n.testAccuracy)}</dd></div>
          <div className="rounded-tile bg-sand p-3"><dt className="text-sm text-muted-foreground">Test macro-F1</dt><dd className="text-2xl font-bold">{n.testMacroF1.toFixed(3)}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-muted-foreground">
          Limit: Nutri-Score is itself a published formula over these nutrients, so the model learns to reproduce an official
          grade rather than discover a new one. On a 50,000-row sample, computing the published formula directly was more
          accurate than the model trained on that sample (95.1% vs 92.8%); whether the full model beats it is not yet measured.
          The "why" under each grade comes from the same model (Shapley values).
        </p>
      </Card>

      <Card className="p-5">
        <h2 className="text-xl font-semibold">Mood</h2>
        <p className="mt-2 text-muted-foreground">
          <strong className="text-foreground">Source: keyword rules + trained model.</strong> Clear words such as "stressed" or
          "tired" decide first. Otherwise a text classifier trained on GoEmotions picks the mood. The classifier alone is weak:
          {' '}{pct(m.testAccuracy)} accuracy, macro-F1 {m.testMacroF1.toFixed(3)} on {m.testRows.toLocaleString('en')} test sentences.
        </p>
      </Card>

      <Card className="p-5">
        <h2 className="text-xl font-semibold">Data</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Products and grades: Open Food Facts, Open Database License (ODbL 1.0). © Open Food Facts contributors.</li>
          <li>Whole foods: USDA FoodData Central SR Legacy, public domain.</li>
          <li>Mood sentences: GoEmotions (Google Research), Apache-2.0.</li>
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">Grades and moods are estimates, not medical or dietary advice.</p>
      </Card>

      <AskHelp />

      <p className="text-sm">
        <a className="font-semibold text-primary underline" href="https://github.com/nikshith-nooka/Smart-Snack-Predictor">Source code and model cards on GitHub</a>
        {' · '}<Link className="font-semibold text-primary underline" to="/">Start</Link>
      </p>
    </article>
  );
};
