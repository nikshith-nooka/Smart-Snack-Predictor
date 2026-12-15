# Contributing

Thanks for helping. This guide covers setup, the tests, how commits are written and how branches flow.

## Setup

You need Python 3.12 and Node 20 or later (CI uses Node 22).

```bash
# Backend
cd backend
python3.12 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt

# Frontend
cd ../frontend
npm ci
```

The tests and the end-to-end suite run on the small fixture catalogue in `backend/tests/fixtures`, so you don't need the 2.5 GB of raw data to contribute. To run the app on the full catalogue, follow [Run it](README.md#run-it) in the README.

Never commit `.env` files, `node_modules`, virtual environments, `backend/data/`, `dist/`, model weights (`backend/models/siglip/`), `playwright-report/` or `test-results/`. They are all in `.gitignore`.

## Tests

Run all of these before you open a pull request. CI runs the same ones.

```bash
# Backend: pytest. Tests that need the full catalogue skip without it.
cd backend && .venv/bin/python -m pytest -q

# Frontend: type check, unit tests (Vitest), production build
cd frontend && npx tsc --noEmit && npm test && npm run build

# End-to-end (Playwright): builds the app, starts the API on the fixture catalogue, runs every journey
# on a desktop viewport and the key ones on a Pixel 7. First time only: npx playwright install chromium
cd frontend && npm run e2e

# Containers
docker compose build
```

`npm run e2e` uses `backend/.venv/bin/python`; set `PYTHON` to use another interpreter. It makes no calls to third-party services: the photo proxy is pointed at a closed local port, so product photos show their placeholder, and the photo recogniser is off. Every end-to-end test fails on a console error or a Content Security Policy violation, so a new warning in the browser console is a failing test, not noise.

When you change behaviour, add or update the test that shows it: a pytest test for the API, a Vitest test for a helper in `frontend/src/lib`, or a Playwright journey in `frontend/e2e` for something a person does in the app.

## Commits

- **One file per commit.** Each commit changes exactly one file, so the history reads file by file and any change is easy to revert. A feature is a run of small commits.
- **Conventional messages**: `type(scope): summary`, in the present tense, lower case, without a full stop. Types in use: `feat`, `fix`, `test`, `docs`, `build`, `ci`, `chore`, `refactor`, `style`. Scopes are optional, for example `api`, `ui`, `e2e`, `backend`, `frontend`, `deps`, `docker`.
- Say what changed for the person using the app where you can: `fix(ui): show the photo placeholder until the image arrives`, not `fix: update SnackPhoto state`.

Examples from the history:

```
feat(search): add query parsing, spelling fixes, synonyms and field-weighted matching
fix(api): 10 s connect timeout for product photos, say when photo naming is unavailable
test(e2e): Discover typo fixes, without X and synonyms
docs: add threat model and security notes
```

## Branches

- Work happens on `dev`, or on a short-lived branch from `dev` that is merged back into it.
- `main` only receives `dev` once CI is green on `dev`. Don't push to `main` directly.
- Open pull requests against `dev`.
- Never force-push a shared branch.

## Product rules

These apply to code, copy and docs alike:

- **No jargon in the app.** The interface talks about grades, snacks and ideas, not models, embeddings or confidence scores.
- **Honest numbers.** Every number in the README or the app comes from a measurement or the data, with a link to how it was measured. Say what a number does not show.
- **Never invent nutrition or claims.** When a value is missing, the app says it is missing. Allergy filtering is best-effort and is always described that way.

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md), not in an issue.
