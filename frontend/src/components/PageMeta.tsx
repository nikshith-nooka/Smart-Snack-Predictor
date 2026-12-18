import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

// Title and description per page, keyed by the path's first segment. Unknown paths get the 404 title.
const PAGES: Record<string, [string, string]> = {
  '': ['Smart Snack: know your snack before the first bite', 'Health grades from a model trained on Open Food Facts, healthier swaps and barcode scanning, with the facts behind every grade.'],
  login: ['Log in', 'Log in to Smart Snack to keep your saved snacks, log and history.'],
  signup: ['Create an account', 'Create a Smart Snack account to keep your saved snacks, log and history.'],
  setup: ['Set up', 'Tell Smart Snack your diet, allergies and goals.'],
  about: ['About', 'How Smart Snack grades snacks: the trained model, its dataset, its test results and its limits.'],
  home: ['Home', 'Snack picks for your diet and goals.'],
  dashboard: ['Home', 'Snack picks for your diet and goals.'],
  discover: ['Discover snacks', 'Search and filter hundreds of thousands of snacks by grade, diet and allergens.'],
  ideas: ['Snack ideas', 'Snack ideas for a craving, an activity or a mood.'],
  generator: ['Snack ideas', 'Snack ideas for a craving, an activity or a mood.'],
  scan: ['Scan a snack', 'Scan a barcode or photograph a snack to see its health grade.'],
  scanner: ['Scan a snack', 'Scan a barcode or photograph a snack to see its health grade.'],
  snack: ['Snack', 'Health grade, nutrition per 100 g and healthier swaps for this snack.'],
  saved: ['Saved snacks', 'The snacks you saved.'],
  history: ['Suggestion history', 'Every set of snack ideas you were shown.'],
  log: ['Snack log', 'What you ate and how you felt.'],
  stats: ['Stats', 'Your snacking at a glance.'],
  analytics: ['Stats', 'Your snacking at a glance.'],
  pantry: ['My pantry', 'Recipes from what you have.'],
  journal: ['Mood journal', 'Write how you feel and get one healthy pick.'],
  compare: ['Check and compare', 'Grade a nutrition label and compare up to 4 snacks.'],
  challenges: ['Weekly challenges', 'Weekly snacking challenges.'],
  settings: ['Settings', 'Diet, allergies, goals, theme and account.'],
  more: ['More', 'Every Smart Snack page.'],
};
const NOT_FOUND: [string, string] = ['Page not found', "There's nothing on this page."];

export const pageMeta = (pathname: string): [string, string] => {
  const [title, description] = PAGES[pathname.split('/')[1] ?? ''] ?? NOT_FOUND;
  return [pathname === '/' ? title : `${title} · Smart Snack`, description];
};

/** Keeps <title> and the meta description in step with the route. */
export function PageMeta() {
  const { pathname } = useLocation();
  useEffect(() => {
    const [title, description] = pageMeta(pathname);
    document.title = title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
  }, [pathname]);
  return null;
}
