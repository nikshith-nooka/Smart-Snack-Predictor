// "Ask about Smart Snack": answers questions about this app only, from the written answers below (taken from the
// README and the About page). Retrieval is BM25 over each answer's question, keywords and text, in the browser, so it
// works offline and can only ever return one of these answers. No match good enough: it says so and offers an issue.
export const REPORT_URL = 'https://github.com/nikshith-nooka/Smart-Snack-Predictor/issues/new';

export type HelpAnswer = { id: string; q: string; keys: string; a: string; link?: string };

export const HELP: HelpAnswer[] = [
  { id: 'grade', q: 'What do the A to E grades mean?', keys: 'grade nutri-score score rating letter health healthy a b c d e how calculated model',
    a: 'Every snack gets a health grade from A (best) to E. A trained model reads the nine nutrients per 100 g on the label and predicts the official Nutri-Score grade. It matched the official grade for 95.4% of 50,373 snacks it had never seen. The About page shows where every number comes from.', link: '/about' },
  { id: 'advice', q: 'Is this medical or dietary advice?', keys: 'medical doctor dietitian advice safe trust diagnosis',
    a: 'No. Grades and moods are estimates from data and models, not medical or dietary advice.' },
  { id: 'allergy', q: 'Can I trust the allergy filter?', keys: 'allergy allergies allergen allergic nut peanut gluten milk avoid filter safe',
    a: 'Allergies and things you avoid are filters, not suggestions: snacks that list them are left out. The filter is best-effort, because it depends on the ingredient and allergen lists in Open Food Facts, which can be incomplete. Always check the label.' },
  { id: 'diet', q: 'Which diets are supported?', keys: 'diet vegan vegetarian keto gluten-free preferences setup settings',
    a: 'Vegan, vegetarian, gluten-free and keto. Set them during setup or later in Settings; suggestions follow the change straight away.', link: '/settings' },
  { id: 'scan', q: 'How do I scan a barcode?', keys: 'scan barcode camera photo upload type code product scanner',
    a: 'Open Scan and take or upload a photo with the barcode in it, or type the barcode number. A barcode in the photo wins. Without one, the server can name the snack from the photo if its photo recogniser is installed; below 60% confidence it says it is not sure and shows its top 3 guesses.', link: '/scan' },
  { id: 'search', q: 'How does search work?', keys: 'search find discover spelling typo brand ingredient without crisps chips',
    a: 'Discover searches by name, brand or ingredient. It fixes spelling ("choclate"), treats UK and US words alike (crisps and chips) and reads "without palm oil" as something to avoid. It then says what it fixed.', link: '/discover' },
  { id: 'swap', q: 'What is a healthier swap?', keys: 'swap healthier alternative replace better instead similar',
    a: 'On a snack\'s page and in your log: up to 3 snacks of the same kind with a better grade that fit your diet and avoid list, each explained with numbers such as "Grade C vs D, 55% less salt per 100 g".' },
  { id: 'offline', q: 'Does it work offline?', keys: 'offline internet connection network no wifi works without',
    a: 'Yes, after one online visit. Saved snacks, history, the log, settings and Your taste work without a connection, and recently opened snack pages stay viewable. New suggestions, search and scans need the server.' },
  { id: 'install', q: 'Can I install it as an app?', keys: 'install app home screen pwa phone desktop add',
    a: 'Yes. Use the browser\'s install button (Chrome, Edge, Android) or the install card on Home and in Settings. On iPhone or iPad, use Share then Add to Home Screen.', link: '/settings' },
  { id: 'waking', q: 'Why does it say it is waking up?', keys: 'waking wake slow loading sleep asleep server starting wait retry error down',
    a: 'The snack service runs on a free Hugging Face Space that sleeps after a quiet spell. The first request wakes it, which can take a few minutes. Press Retry when it is up; your saved data is not affected.' },
  { id: 'account', q: 'Do I need an account?', keys: 'account sign up signup register login log in guest without required',
    a: 'No. Continue without an account and everything is kept in this browser. An account keeps your suggestion history on the server so it follows you to another device.' },
  { id: 'stored', q: 'What data is stored and where?', keys: 'privacy data stored where server browser keep collect private',
    a: 'Your profile, log, saved snacks, journal and taste stay in this browser. An account adds only your name, email, a salted password hash and your suggestion history on the server (Cloudflare D1). What a request needs, such as your diet, is sent with it and not kept.' },
  { id: 'export', q: 'How do I download or delete my data?', keys: 'download export delete remove erase data account clear gdpr',
    a: 'Settings → Account and data: Download my data saves everything as a JSON file. Delete my account (or Clear guest data) removes it from this browser and, with an account, from the server.', link: '/settings' },
  { id: 'password', q: 'I forgot my password', keys: 'forgot password reset change lost recover',
    a: 'There is no password reset yet. You can keep using the app as a guest, or make a new account.' },
  { id: 'theme', q: 'Is there a dark mode?', keys: 'dark mode light theme colour color appearance night',
    a: 'Yes. Settings → Appearance: System, Light or Dark.', link: '/settings' },
  { id: 'ideas', q: 'How are snack ideas chosen?', keys: 'ideas suggestions craving activity mood time recommend generator picks',
    a: 'Ideas mix homemade USDA MyPlate recipes with packaged snacks. Your diet and allergy filters plus craving, activity, mood and time-of-day rules apply, and everything is ranked by the grade model.', link: '/ideas' },
  { id: 'journal', q: 'What does the mood journal do?', keys: 'journal mood feel feeling emotion stressed tired voice microphone',
    a: 'Write how you feel. Clear words such as "stressed" decide first; otherwise a small text model reads the mood. It then suggests one healthy snack for that mood. The mood model is weak on its own (69.3% accuracy).', link: '/journal' },
  { id: 'taste', q: 'What is Your taste?', keys: 'taste learn personal personalised for you reorder saved opened not for me reset',
    a: 'What you save, log, open or mark "Not for me" gently reorders suggestions, never past a better grade or your filters. Settings → Your taste shows what was learned, with resets.', link: '/settings' },
  { id: 'data', q: 'Where does the nutrition data come from?', keys: 'data source open food facts usda where from database nutrition products',
    a: 'Packaged products from Open Food Facts (ODbL), whole foods from USDA FoodData Central and recipes from USDA MyPlate Kitchen. Nutrition facts are never invented: a missing value is named as missing.', link: '/about' },
  { id: 'compare', q: 'Can I compare snacks?', keys: 'compare side by side two snacks versus vs check label',
    a: 'Yes. Compare puts 2 to 4 snacks side by side per 100 g, and you can grade your own nutrition label there too.', link: '/compare' },
  { id: 'pantry', q: 'What is the pantry?', keys: 'pantry ingredients home cook recipe what i have',
    a: 'List what you have, and Pantry shows recipes those items cover (salt, oil, water and spices assumed), then graded pairings of your items.', link: '/pantry' },
  { id: 'log', q: 'How do I log a snack?', keys: 'log logged track eat ate calories streak coins challenges stats',
    a: 'Open a snack and press Log. The log, calories, streak, coins, challenges and stats follow written rules and are kept in this browser.', link: '/log' },
  { id: 'cost', q: 'Is it free?', keys: 'free cost price pay subscription key api',
    a: 'Yes. There is no payment and no API key.' },
  { id: 'bug', q: 'How do I report a problem?', keys: 'bug problem broken report issue feedback contact help wrong',
    a: 'Open an issue on GitHub with what you did and what you saw.', link: REPORT_URL },
];

const STOP = new Set('a an the is are do does i my me it to of in on for and or can how what why which where with this that be at by from as you your'.split(' '));
const tokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/)
  .filter(t => t && !STOP.has(t)).map(t => t.length > 4 ? t.replace(/(ing|ed|es|s)$/, '') : t);

const docs = HELP.map(h => tokens(`${h.q} ${h.keys}`)); // not the answer text: a stray word there (e.g. "write") would pull in off-topic questions
const avgLen = docs.reduce((n, d) => n + d.length, 0) / docs.length;
const df = new Map<string, number>();
for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);

/** BM25 (k1 1.2, b 0.75). */
function score(query: string[], doc: string[]) {
  let s = 0;
  for (const t of new Set(query)) {
    const f = doc.filter(x => x === t).length;
    if (!f) continue;
    const idf = Math.log(1 + (docs.length - df.get(t)! + 0.5) / (df.get(t)! + 0.5));
    s += idf * (f * 2.2) / (f + 1.2 * (0.25 + 0.75 * doc.length / avgLen));
  }
  return s;
}

/** The best answer, or null when nothing matches well enough (questions about anything but this app). */
export function askHelp(question: string): HelpAnswer | null {
  const q = tokens(question);
  if (!q.length) return null;
  let best = -1, at = 0;
  docs.forEach((d, i) => { const s = score(q, d); if (s > best) { best = s; at = i; } });
  return best >= 2.5 ? HELP[at] : null; // ponytail: fixed threshold, tuned on help.test.ts; revisit if answers grow
}
