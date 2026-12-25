# Features in detail

Every screen and feature of Smart Snack Predictor, with screenshots. The short version is in the [README](../README.md); the written rules behind the features are in [rules.md](rules.md).

![Smart Snack Predictor: health grades A to E per 100 g](banner.svg)

Know your snack before the first bite. Smart Snack gives every snack a health grade from A to E, suggests snacks that fit your diet and skip what you're allergic to, explains each suggestion with numbers per 100 g, and points to a healthier swap of the same kind. Scan a barcode, search by name, or tell it what you're craving or how you feel.

Run it on your own machine and your diet, log, journal and photos stay on it (only product photos are fetched from Open Food Facts, and the journal's optional microphone runs a Whisper tiny speech model inside your browser, downloaded once). The hosted version at https://smartsnack.nikshith.cv uses Cloudflare for the pages and Hugging Face for the snack service ([what that means for your data](deploy.md#what-the-hosted-version-sees)). No API key is needed. An account is optional: it keeps your suggestion history on the site's server (Cloudflare D1) so it follows you to another device, and everything else stays in the browser. suggestions come from a real nutrition dataset (Open Food Facts and USDA), grades and moods from small models trained on that data, and everything else from written rules that the app shows you. Nutrition facts are never invented. When a value is missing, the app says so, and allergy filtering is always described as best-effort.

## Features

- **Health grades for 344,036 packaged snacks** from Open Food Facts, plus USDA whole foods and 193 homemade MyPlate recipes. Each snack page shows the grade, why it got it, nutrition per 100 g, ingredients and allergens.
- **Snack ideas that fit you**: diet (vegan, vegetarian, gluten-free, keto), allergies and ingredients to avoid are filters, not suggestions. Ideas can follow a craving, an activity, a mood or what's in your pantry.
- **Healthier swaps** of the same kind with a better grade, explained with the data's own numbers ("Grade C vs D, 55% less salt per 100 g").
- **Search that forgives typos** ("choclate"), understands UK and US words (crisps and chips) and reads "without palm oil".
- **Scan** a barcode from a photo, or type it. With the optional photo recogniser installed, a photo of the snack itself works too.
- **Your taste**: what you save, log and open gently reorders suggestions, never past a better grade, and you can see and reset what it learned.
- **Works offline** once opened: saved snacks, your log, settings and recently opened snack pages stay available.
- **Private by design**: your log, settings, journal and taste are kept in your browser; an account adds only your name, email, a salted password hash and your suggestion history on the server. What a request needs (diet, allergies, snack ids, journal text, a scanned photo) is sent with it, and the API neither keeps nor logs it.
- Light and dark themes, phone and desktop layouts, keyboard and screen-reader friendly.

**Built with:** React 19, TypeScript, Vite and Tailwind; FastAPI, pandas and scikit-learn on Python 3.12; SigLIP (PyTorch, Transformers) for photos and zxing-cpp for barcodes; Cloudflare Workers and a Hugging Face Space for the live app; pytest, Vitest and Playwright for tests.

## What it does

The journey is welcome → create an account, log in or continue as a guest → four optional setup questions (favourite kinds of snack, diet, things to avoid, goals) → Home. Every answer can be changed later in Settings, and results follow the change straight away.

| Feature | How it works |
|---|---|
| Accounts | Optional, served by the site's Cloudflare Worker from a D1 database ([cloudflare/account.js](../cloudflare/account.js)). Passwords are hashed with PBKDF2-SHA-256 (100,000 rounds, the most Workers allow, and a 16-byte salt per user). The session is an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie, and only its SHA-256 is stored, so no token is ever visible to page scripts or `localStorage`. Every query is a prepared statement, and every history route returns only the caller's rows. Sign-up and log-in are rate limited (per address and per email), and every POST must come from the site's own origin. Download my data, log out and delete my account (which deletes the server rows too) are in Settings. There is no password reset yet. A guest needs no account at all. |
| Home | Greeting, search, category chips, a daily homemade idea, today's calories (or an invitation to add body stats), streak and coins, your picks (each with a "Not for me" button, and a line such as "Because you saved Natural Almonds" when your own activity lifted it), rails for your favourite categories, widely sold snacks, recently suggested and saved snacks. |
| Your taste | Learned from what you save, log, open and mark "not for me", kept per account in the browser and sent with each request (the server stores none of it). It nudges Picked for you, Ideas and Discover's "For you" order towards the categories, brands and name words you favour, and never brings back anything your diet, allergies, avoid list or goals leave out. Settings → Your taste shows what was learned and where it came from, with a reset for each signal and for all of it. Download my data includes it. |
| Discover | Search by name, brand or ingredient, with spelling fixes ("choclate" → chocolate), UK/US words treated alike (crisps and chips, biscuits and cookies) and "without X" or "X-free" sent through the avoid-list filter. The page says what it fixed or added. Filter by category (homemade or one of 7 packaged groups) or by a collection, sort by best match, grade, protein, fibre, sugar, calories, how widely sold or "For you" (which spreads look-alike snacks apart), and optionally match your diet and avoid list. |
| Collections | High protein grade A, Under 100 kcal, Vegan & nut-free, Lunchbox friendly and Seasonal homemade. Each is a written rule, shown above its results. |
| Healthier swaps | On a snack's page, and in the Log for snacks you logged: up to 3 snacks of the same kind with a strictly better grade that fit your diet and avoid list, each explained with numbers from the data, such as "Grade C vs D, 55% less salt and 20% less saturated fat per 100 g". A missing value is named, never guessed. |
| Offline | Installable app (Chrome or Edge's install button, or the card on Home and in Settings). Saved snacks, history, the log, settings and Your taste work without a connection; the last 60 snack pages and 120 photos you opened stay viewable; Home shows the last picks it received, marked "Saved earlier, may be out of date"; a typed barcode opens a snack you viewed before. Snacks logged offline are counted in a banner and get their swap ideas when you're back online. |
| Snack ideas | Ideas that mix homemade snacks (USDA MyPlate Kitchen recipes, the ones your pantry covers first) with packaged snacks from Open Food Facts. Diet and allergy filters plus craving, activity, mood and time-of-day rules apply to both. Everything is ranked by the Nutri-Score model. |
| Snack detail | Takes a recipe id, a barcode or any snack name and matches it to a recipe, a USDA food or a product. If the match is not exact it says "Closest match for …". Shows the photo, grade scale, a "Why this snack" list built from the model's explanation plus your diet and avoid-list checks, ingredients, steps for recipes, nutrition per 100 g, allergens, similar snacks, and buttons to log, save or compare. |
| Saved and history | Heart any snack to save it. Every set of ideas you are shown (Home, Ideas, Journal, Scan, Pantry) is kept in a history: signed in, on your account (the last 50 are shown, on any device); as a guest, the last 30 in this browser. |
| Check and compare | Grade your own nutrition label, or compare 2–4 snacks side by side. |
| Scan | A barcode in the photo (zxing-cpp) wins. If there is no known barcode, a local photo recogniser (SigLIP, zero-shot over 191 snacks) names the snack, then looks up its nutrition and grade. Below 60 % confidence it says it is not sure and shows its top 3 guesses. |
| Pantry | Recipes your pantry covers (salt, oil, water and spices assumed), then graded pairings of your items. |
| Journal | A local mood classifier picks one Healthy snack and explains it in terms of that mood. |
| Challenges, coins, streak, log, stats | Deterministic rules, stored in the browser's `localStorage`. |

## Screenshots

| | |
|---|---|
| ![Welcome screen with three homemade snack photos and their grades](screenshots/desktop-welcome-light.webp) | ![Discover search for "choclate without peanut": the page says it fixed the spelling and left out peanut](screenshots/desktop-discover-light.webp) |
| ![A snack page's healthier swaps, each with its grade and per-100 g numbers](screenshots/desktop-snack-light.webp) | ![Snack ideas for a crunchy craving while tired](screenshots/desktop-ideas-light.webp) |
| ![Two snacks compared side by side per 100 g, with the healthiest pick marked](screenshots/desktop-compare-light.webp) | ![A barcode photo scan that found the exact product](screenshots/desktop-scan-light.webp) |
| ![Settings, Your taste: what the app learned from saved and opened snacks, with resets](screenshots/desktop-taste-light.webp) | ![Home in the dark theme](screenshots/desktop-home-dark.webp) |

| | | | |
|---|---|---|---|
| ![Home on a phone](screenshots/phone-home-light.webp) | ![Discover on a phone](screenshots/phone-discover-light.webp) | ![A snack page on a phone, with an allergy alert](screenshots/phone-snack-light.webp) | ![The snack log with a swap idea](screenshots/phone-log-light.webp) |
| ![Home on a phone, dark theme](screenshots/phone-home-dark.webp) | ![Saved snacks, dark theme](screenshots/phone-saved-dark.webp) | ![A snack page in the dark theme on a desktop](screenshots/desktop-snack-dark.webp) | |

Screenshots are of the real app on the full catalogue (desktop 1440 px wide, phone 390 px), with product photos from Open Food Facts (CC BY-SA).

## AI map

| Feature | Kind | What runs | Online or offline |
|---|---|---|---|
| Health grade A–E | Ours (trained) | HistGradientBoosting on per-100 g nutrients ([model card](../MODEL_CARD_NUTRISCORE.md)) | Server |
| Mood from a journal entry | Rules, then ours (trained) | Keyword rules first, then a text classifier trained on GoEmotions ([model card](../MODEL_CARD_MOOD.md)) | Server |
| Photo recogniser | Pretrained | SigLIP zero-shot over 191 snacks, only when the server has it installed ([model card](../MODEL_CARD_VISION.md)) | Server |
| Barcode in a photo | Library | zxing-cpp | Server |
| Voice input (journal) | Pretrained | Whisper tiny (English, 8-bit) in the browser through transformers.js and ONNX Runtime | Downloads about 41 MB once, then offline |
| Ask about Smart Snack (About page) | Rules | BM25 retrieval over the app's own written answers; it answers about this app only and says when it doesn't know | Offline |
| Suggestions, swaps, search, taste, challenges | Rules | Written filters and rankings, shown in the app | Server (taste in the browser) |
| Gemini | Not used | No key is configured | n/a |

The help box was checked on 20 questions written for it (20 of 20 right, after tuning its keywords on those same questions) and on 10 it had not seen (8 right; the other 2 got "I don't have an answer", never a wrong one): [help.test.ts](../frontend/src/lib/help.test.ts).

## Design

One set of colour tokens (CSS variables) drives a light and a dark theme, following the system setting unless you pick one. It uses Ledger, the theme shared by all my projects: cool neutrals, IBM Plex Sans with Plex Mono for numbers, and one accent per app (Smart Snack's is green, `#2E7D32` light / `#59C25F` dark). Text contrast meets WCAG AA in both themes: body text 16.6:1 (light) and 15.9:1 (dark), secondary text at least 7.7:1, the accent as text at least 4.8:1, and text on accent buttons at least 5.1:1. Errors always show a warning icon with words, never colour alone, and the error red (`#B42318` / `#FF8A7A`, 6.1:1 and 8.1:1 on the page) is clearly different from every app's accent (CIEDE2000 difference at least 12; 61 for Smart Snack's green). `python3 frontend/scripts/ledger_contrast.py` recomputes every pair and fails if a contrast drops below 4.5:1 or an accent gets too close to the error red. Keyboard focus is always visible, every control has a label, and reduced-motion settings are respected. Phones get a bottom tab bar with a raised Scan button; tablets and desktops get a top bar, and Discover gets a filter sidebar.
