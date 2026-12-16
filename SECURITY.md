# Security policy

## Supported versions

There are no tagged releases yet. Security fixes go to the `dev` branch and reach `main` with the next merge.

| Version | Supported |
|---|---|
| `dev` (latest commit) | Yes |
| `main` (latest commit) | Yes |
| Any older commit | No |

## Reporting a vulnerability

Please report a vulnerability privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability** ([direct link](https://github.com/nikshith-nooka/Smart-Snack-Predictor/security/advisories/new)). Please don't open a public issue, pull request or discussion for it.

Include what you can of:

- what is affected (an endpoint, a page, the Docker images, a dependency);
- how to reproduce it, ideally with a request or a short script;
- what an attacker could do with it.

What to expect:

- an acknowledgement within 7 days;
- an assessment, and a fix or a mitigation plan, within 30 days for a confirmed issue;
- credit in the advisory and the changelog, if you want it.

This is a personal project maintained in spare time, so these are aims, not guarantees.

## Scope

In scope: the FastAPI backend (`backend/app`), the React app (`frontend/src`), the Dockerfiles and `docker-compose.yml`, the CI workflow, and the live app at https://smartsnack.nikshith.cv (`cloudflare/`, `deploy/huggingface/`). Please test against a copy on your own computer, not the live app: it runs on small free plans.

Out of scope:

- Data stored in the browser. Accounts and everything a person saves live unencrypted in `localStorage` by design, and the app says so. Reading them needs access to the browser profile.
- The accuracy of nutrition data from Open Food Facts or USDA, and the allergy filter, which is best-effort and says so. Please report wrong data to [Open Food Facts](https://world.openfoodfacts.org/) directly.
- Deployments run by someone else.
- Denial of service that needs more traffic than the documented rate limits allow.

The threat model, the trust boundaries and how each risk is handled are in [docs/security.md](docs/security.md).
